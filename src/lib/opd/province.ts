import "server-only";

import { isWaitDbConfigured, pgQuery, WaitDbConfigError, withPgTransaction, type Queryable } from "@/lib/db/pg";

import { singleParam, type HistoryParams } from "./history-range";
import { withComputeSlot } from "./history";
import { HISTORY_MIN_DATE } from "./history-types";
import {
  buildProvince,
  provinceView,
  provinceWindowStart,
  type ProvinceComputed,
  type ProvinceDay,
  type ProvinceGroupRow,
} from "./province-stats";
import { PROVINCIAL_PERIODS, type ProvinceResult, type ProvincialPeriodKey } from "./province-types";
import { SHOWN_BY_CONFIG } from "./shown";

/**
 * "แบบจังหวัด" tab (/opd/province, public): the hospital-wide groups of
 * db/019 (wait.opd_daily_group) by month and day, read ONLY from PostgreSQL.
 * Contract: province-types.ts; definitions and suppression:
 * docs/opd-history.md "แท็บแบบจังหวัด".
 *
 * - A day counts only when every opd_daily row of it is finalized (so never
 *   today), at least one row is of a shown clinic, every row has
 *   groups_at = steps_at, all with the same steps_at, and only group rows
 *   with computed_at = that steps_at are read (the rules of db/019).
 * - At most PROVINCE_MAX_MONTHS calendar months, ending with the month of
 *   the latest finalized day: one computation of every period, month and
 *   day of the window per data version (each row and period suppressed
 *   on its own, province-stats.ts), cached and shared by every request
 *   (each request only picks its slice).
 * - The computation takes a slot of history.ts (at most 2 at once, the
 *   others wait without a database connection).
 */

const META_TTL_MS = 10_000;
const RESULT_TTL_MS = 10 * 60 * 1000;

interface Meta {
  /** null = no finalized day. */
  lastDay: string | null;
  /** Changes whenever finalized days, their groups or opd_clinic_config change. */
  version: string;
}

interface ProvinceStore {
  meta?: { at: number; value: Promise<Meta> };
  result?: { at: number; version: string; value: ProvinceComputed | null };
  computing?: { version: string; value: Promise<ProvinceComputed | null> };
}

const globalStore = globalThis as unknown as { __waitOpdProvince?: ProvinceStore };
const store: ProvinceStore = (globalStore.__waitOpdProvince ??= {});

/** Finalized days (every row finalized, before today), from $1 on. */
const FINALIZED_DAYS = `
       FROM opd_daily d
       LEFT JOIN opd_clinic_config c ON c.clinic_code = d.clinic_code
      WHERE d.visit_date >= $1::date AND d.visit_date < (now() AT TIME ZONE 'Asia/Bangkok')::date
      GROUP BY d.visit_date
     HAVING bool_and(d.finalized_at IS NOT NULL)`;

/** As readMeta of history.ts, plus groups_at (the groups of db/019). */
export async function readProvinceMeta(db: Queryable): Promise<Meta> {
  const [row] = await db.query<{ last_day: string | null; version: string }>(
    `WITH day AS (
       SELECT d.visit_date, count(*) AS row_count, max(d.finalized_at) AS finalized_at,
              max(d.updated_at) AS updated_at, max(d.steps_at) AS steps_at, max(d.groups_at) AS groups_at
       ${FINALIZED_DAYS}
     )
     SELECT max(visit_date) AS last_day,
            concat_ws('|', count(*), sum(row_count), max(finalized_at), max(updated_at), max(steps_at), max(groups_at),
                      (SELECT md5(coalesce(string_agg(c::text, ',' ORDER BY c.clinic_code), ''))
                         FROM opd_clinic_config c)) AS version
       FROM day`,
    [HISTORY_MIN_DATE],
  );
  return { lastDay: row.last_day, version: row.version };
}

/** The finalized days of the window that have a shown clinic, and whether their groups are valid. */
async function loadDays(tx: Queryable, from: string): Promise<ProvinceDay[]> {
  return tx.query<ProvinceDay>(
    `SELECT d.visit_date,
            coalesce(bool_and(d.steps_at IS NOT NULL AND d.groups_at IS NOT NULL AND d.groups_at = d.steps_at)
                     AND min(d.steps_at) = max(d.steps_at), false) AS valid
     ${FINALIZED_DAYS}
        AND bool_or(${SHOWN_BY_CONFIG})
      ORDER BY d.visit_date`,
    [from],
  );
}

/** The group rows of the valid days of the window, summed per day, period, appointment and LX. */
async function loadRows(tx: Queryable, from: string): Promise<ProvinceGroupRow[]> {
  return tx.query<ProvinceGroupRow>(
    `WITH day AS (
       SELECT d.visit_date, min(d.steps_at) AS steps_at
       ${FINALIZED_DAYS}
          AND bool_or(${SHOWN_BY_CONFIG})
          AND bool_and(d.steps_at IS NOT NULL AND d.groups_at IS NOT NULL AND d.groups_at = d.steps_at)
          AND min(d.steps_at) = max(d.steps_at)
     )
     SELECT g.visit_date, g.period, g.appt, (g.lab OR g.xray OR g.special) AS lx,
            sum(g.seen)::int AS seen, sum(g.steps_n)::int AS steps_n,
            sum(g.step_wait_screen_sec) AS step_wait_screen_sec,
            sum(g.step_wait_doctor_sec) AS step_wait_doctor_sec,
            sum(g.step_wait_rx_sec) AS step_wait_rx_sec
       FROM opd_daily_group g
       JOIN day ON day.visit_date = g.visit_date AND g.computed_at = day.steps_at
      GROUP BY g.visit_date, g.period, g.appt, (g.lab OR g.xray OR g.special)
      ORDER BY 1, 2, 3, 4`,
    [from],
  );
}

/** One computation of the whole window, in one snapshot (the limits are read again inside it). */
function compute(): Promise<ProvinceComputed | null> {
  return withPgTransaction(
    async (tx) => {
      const { lastDay } = await readProvinceMeta(tx);
      if (!lastDay) return null;
      const from = provinceWindowStart(lastDay);
      const days = await loadDays(tx, from);
      const rows = await loadRows(tx, from);
      return buildProvince(days, rows);
    },
    { snapshot: true },
  );
}

function getMeta(): Promise<Meta> {
  const now = Date.now();
  if (store.meta && now - store.meta.at < META_TTL_MS) return store.meta.value;
  const value = readProvinceMeta({ query: pgQuery });
  store.meta = { at: now, value };
  value.catch(() => {
    if (store.meta?.value === value) store.meta = undefined;
  });
  return value;
}

/** The cached computation of this version, or one shared computation (a failed one is not kept). */
async function cached(version: string): Promise<ProvinceComputed | null> {
  const hit = store.result;
  if (hit && hit.version === version && Date.now() - hit.at < RESULT_TTL_MS) return hit.value;
  if (store.computing?.version === version) return store.computing.value;
  const value = withComputeSlot(compute)
    .then((result) => {
      store.result = { at: Date.now(), version, value: result };
      return result;
    })
    .finally(() => {
      if (store.computing?.value === value) store.computing = undefined;
    });
  store.computing = { version, value };
  return value;
}

/** ?shift=am|pm (anything else: ทั้งวัน) and ?month=YYYY-MM (not checked against the data here). */
export function parseProvinceParams(params: HistoryParams): { shift: ProvincialPeriodKey; month: string | null } {
  const shift = singleParam(params.shift);
  const month = singleParam(params.month);
  return {
    shift: PROVINCIAL_PERIODS.find((p) => p.key === shift)?.key ?? "all",
    month: month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null,
  };
}

const EMPTY_MESSAGE = "ยังไม่มีวันที่ปิดยอดแล้วและคำนวณกลุ่มแบบจังหวัดแล้ว";

/**
 * The tab for the URL parameters. An unknown month (or one without valid
 * days in the window) shows level 1 with a notice. Throws only on database
 * or configuration errors.
 */
export async function getOpdProvince(params: HistoryParams): Promise<ProvinceResult> {
  if (!isWaitDbConfigured()) throw new WaitDbConfigError("wait database is not configured");
  const { shift, month } = parseProvinceParams(params);
  const requested = singleParam(params.month);
  const { lastDay, version } = await getMeta();
  if (!lastDay) return { status: "empty", message: EMPTY_MESSAGE };
  const computed = await cached(version);
  if (!computed) return { status: "empty", message: EMPTY_MESSAGE };
  const data = provinceView(computed, shift, month);
  const notice =
    requested && requested !== "all" && data.month === null ? "ไม่มีข้อมูลของเดือนที่เลือก แสดงภาพรวมทุกเดือนแทน" : null;
  return { status: "ok", data, notice };
}

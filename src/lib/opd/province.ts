import "server-only";

import { isWaitDbConfigured, pgQuery, WaitDbConfigError, withPgTransaction, type Queryable } from "@/lib/db/pg";

import { HISTORY_MAX_RANGE_DAYS, singleParam, type HistoryParams } from "./history-range";
import { withComputeSlot } from "./history";
import { HISTORY_MIN_DATE } from "./history-types";
import { buildProvinceRows, type ProvinceGroupRow, type ProvinceRowsByShift } from "./province-stats";
import {
  PROVINCE_MAX_MONTHS,
  PROVINCIAL_PERIODS,
  type ProvinceMonth,
  type ProvinceRange,
  type ProvinceResult,
  type ProvincialPeriodKey,
} from "./province-types";

/**
 * "แบบจังหวัด" tab (/opd/province, public): the figures of the province's
 * standard query (db/022 wait.opd_std_group, written by the OPD worker for
 * days before today and by backfill-opd.mjs --province-std-only), read ONLY
 * from PostgreSQL. Contract: province-types.ts; definitions and
 * suppression: docs/opd-history.md "แท็บแบบจังหวัด".
 *
 * - A day counts when it has an opd_std_day row (its group rows are written
 *   with it, in one transaction): never today.
 * - Range: ?month=YYYY-MM (the computed part of that month), or ?from= &
 *   ?to= (at most HISTORY_MAX_RANGE_DAYS days, from HISTORY_MIN_DATE to the
 *   latest computed day); default: the month of the latest computed day.
 * - One computation per range and data version (all three periods), cached
 *   10 min (at most MAX_CACHED ranges), taking a compute slot of history.ts.
 */

const META_TTL_MS = 10_000;
const RESULT_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED = 48;

interface Meta {
  /** null = no computed day (or db/022 not applied). */
  firstDay: string | null;
  lastDay: string | null;
  /** Changes whenever computed days or department names change. */
  version: string;
}

interface Computed {
  days: number;
  byShift: ProvinceRowsByShift;
}

interface ProvinceStore {
  meta?: { at: number; value: Promise<Meta> };
  results: Map<string, { at: number; value: Computed }>;
  computing: Map<string, Promise<Computed>>;
}

const globalStore = globalThis as unknown as { __waitOpdProvinceStd?: ProvinceStore };
const store: ProvinceStore = (globalStore.__waitOpdProvinceStd ??= { results: new Map(), computing: new Map() });

/** Meta of the computed days; db/022 not applied = no day. */
export async function readProvinceMeta(db: Queryable): Promise<Meta> {
  const [ok] = await db.query<{ ok: boolean }>("SELECT to_regclass('wait.opd_std_day') IS NOT NULL AS ok");
  if (!ok?.ok) return { firstDay: null, lastDay: null, version: "none" };
  const [row] = await db.query<{ first_day: string | null; last_day: string | null; version: string }>(
    `SELECT min(visit_date) AS first_day, max(visit_date) AS last_day,
            concat_ws('|', count(*), max(computed_at),
                      (SELECT md5(coalesce(string_agg(dep_code || '=' || dep_name, ',' ORDER BY dep_code), ''))
                         FROM opd_std_department)) AS version
       FROM opd_std_day
      WHERE visit_date >= $1::date`,
    [HISTORY_MIN_DATE],
  );
  return { firstDay: row.first_day, lastDay: row.last_day, version: row.version };
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

function isRealDate(s: string | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

/** First day of the month select: the month of `lastDay` and the PROVINCE_MAX_MONTHS - 1 months before it. */
export function provinceWindowStart(lastDay: string): string {
  const [y, m] = lastDay.split("-").map(Number);
  const index = y * 12 + (m - 1) - (PROVINCE_MAX_MONTHS - 1);
  const start = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
  return start < HISTORY_MIN_DATE ? HISTORY_MIN_DATE : start;
}

/** Last day of the month "YYYY-MM". */
function monthEnd(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** ?shift=am|pm (anything else: ทั้งวัน), ?month=YYYY-MM, ?from= / ?to= (checked against the data later). */
export function parseProvinceParams(params: HistoryParams): {
  shift: ProvincialPeriodKey;
  month: string | null;
  from: string | null;
  to: string | null;
} {
  const shift = singleParam(params.shift);
  const month = singleParam(params.month);
  const from = singleParam(params.from);
  const to = singleParam(params.to);
  return {
    shift: PROVINCIAL_PERIODS.find((p) => p.key === shift)?.key ?? "all",
    month: month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null,
    from: isRealDate(from) ? from : null,
    to: isRealDate(to) ? to : null,
  };
}

/**
 * The range of the request within the data (pure).
 * -> { range, notice } (notice: what was asked for and could not be shown).
 */
export function resolveRange(
  p: ReturnType<typeof parseProvinceParams>,
  asked: { from?: string; to?: string; month?: string },
  firstDay: string,
  lastDay: string,
): { range: ProvinceRange; notice: string | null } {
  const min = firstDay > HISTORY_MIN_DATE ? firstDay : HISTORY_MIN_DATE;
  const latest = lastDay.slice(0, 7);
  const ofMonth = (ym: string): ProvinceRange => ({
    from: `${ym}-01` < min ? min : `${ym}-01`,
    to: monthEnd(ym) > lastDay ? lastDay : monthEnd(ym),
    month: ym,
  });
  if (asked.from !== undefined || asked.to !== undefined) {
    if (p.from && p.to && p.from <= p.to) {
      const from = p.from < min ? min : p.from;
      const to = p.to > lastDay ? lastDay : p.to;
      if (from <= to && daysBetween(from, to) + 1 <= HISTORY_MAX_RANGE_DAYS) {
        const clipped = from !== p.from || to !== p.to;
        return {
          range: { from, to, month: null },
          notice: clipped ? "ช่วงวันที่ที่เลือกเกินช่วงที่มีข้อมูล แสดงเฉพาะส่วนที่มีข้อมูล" : null,
        };
      }
      return {
        range: ofMonth(latest),
        notice:
          from <= to
            ? `ช่วงวันที่ยาวเกิน ${HISTORY_MAX_RANGE_DAYS} วัน แสดงเดือนล่าสุดแทน`
            : "ไม่มีข้อมูลในช่วงวันที่ที่เลือก แสดงเดือนล่าสุดแทน",
      };
    }
    return { range: ofMonth(latest), notice: "ช่วงวันที่ไม่ถูกต้อง แสดงเดือนล่าสุดแทน" };
  }
  if (asked.month !== undefined) {
    if (p.month && p.month >= min.slice(0, 7) && p.month <= latest) return { range: ofMonth(p.month), notice: null };
    return { range: ofMonth(latest), notice: "ไม่มีข้อมูลของเดือนที่เลือก แสดงเดือนล่าสุดแทน" };
  }
  return { range: ofMonth(latest), notice: null };
}

/** Months with computed days in the month select's window, newest first. */
async function loadMonths(db: Queryable, lastDay: string): Promise<ProvinceMonth[]> {
  return db.query<ProvinceMonth>(
    `SELECT to_char(visit_date, 'YYYY-MM') AS month, count(*)::int AS days
       FROM opd_std_day
      WHERE visit_date >= $1::date
      GROUP BY 1
      ORDER BY 1 DESC`,
    [provinceWindowStart(lastDay)],
  );
}

/** One computation of a range, in one snapshot. */
function compute(from: string, to: string): Promise<Computed> {
  return withPgTransaction(
    async (tx) => {
      const [d] = await tx.query<{ days: number }>(
        "SELECT count(*)::int AS days FROM opd_std_day WHERE visit_date BETWEEN $1::date AND $2::date",
        [from, to],
      );
      const rows = await tx.query<ProvinceGroupRow>(
        `SELECT g.dep_code, g.period, g.appt, g.lab_xray,
                sum(g.visits)::int AS visits,
                sum(g.screen_n)::int AS screen_n, sum(g.screen_sec)::float8 AS screen_sec,
                sum(g.doctor_n)::int AS doctor_n, sum(g.doctor_sec)::float8 AS doctor_sec,
                sum(g.drug_n)::int AS drug_n, sum(g.drug_sec)::float8 AS drug_sec,
                sum(g.total_n)::int AS total_n, sum(g.total_sec)::float8 AS total_sec,
                sum(g.screen_neg + g.doctor_neg + g.drug_neg + g.total_neg)::int AS neg
           FROM opd_std_group g
           JOIN opd_std_day d ON d.visit_date = g.visit_date
          WHERE g.visit_date BETWEEN $1::date AND $2::date
          GROUP BY 1, 2, 3, 4`,
        [from, to],
      );
      const names = await tx.query<{ dep_code: string; dep_name: string }>("SELECT dep_code, dep_name FROM opd_std_department");
      return { days: d?.days ?? 0, byShift: buildProvinceRows(rows, new Map(names.map((n) => [n.dep_code, n.dep_name]))) };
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

/** The cached computation of this range and version, or one shared computation (a failed one is not kept). */
async function cached(version: string, from: string, to: string): Promise<Computed> {
  const key = `${version}#${from}#${to}`;
  const hit = store.results.get(key);
  if (hit && Date.now() - hit.at < RESULT_TTL_MS) return hit.value;
  const running = store.computing.get(key);
  if (running) return running;
  const value = withComputeSlot(() => compute(from, to))
    .then((result) => {
      store.results.delete(key);
      store.results.set(key, { at: Date.now(), value: result });
      // drop other versions, then the oldest ranges (a Map keeps insertion order)
      for (const k of [...store.results.keys()]) if (!k.startsWith(`${version}#`)) store.results.delete(k);
      while (store.results.size > MAX_CACHED) store.results.delete(store.results.keys().next().value!);
      return result;
    })
    .finally(() => store.computing.delete(key));
  store.computing.set(key, value);
  return value;
}

const EMPTY_MESSAGE = "ยังไม่มีข้อมูลตาม query มาตรฐานของจังหวัด (คำนวณทุกวันหลังปิดวัน และย้อนหลังด้วยคำสั่ง backfill)";

/** The tab for the URL parameters. Throws only on database or configuration errors. */
export async function getOpdProvince(params: HistoryParams): Promise<ProvinceResult> {
  if (!isWaitDbConfigured()) throw new WaitDbConfigError("wait database is not configured");
  const p = parseProvinceParams(params);
  const { firstDay, lastDay, version } = await getMeta();
  if (!firstDay || !lastDay) return { status: "empty", message: EMPTY_MESSAGE };
  const { range, notice } = resolveRange(
    p,
    { from: singleParam(params.from), to: singleParam(params.to), month: singleParam(params.month) },
    firstDay,
    lastDay,
  );
  const [months, computed] = await Promise.all([loadMonths({ query: pgQuery }, lastDay), cached(version, range.from, range.to)]);
  const view = computed.byShift[p.shift];
  return {
    status: "ok",
    notice,
    data: {
      shift: p.shift,
      range,
      days: computed.days,
      calendarDays: daysBetween(range.from, range.to) + 1,
      months,
      firstDay,
      lastDay,
      negatives: view.negatives,
      values: view.values,
      total: view.total,
      rows: view.rows,
    },
  };
}

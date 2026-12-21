import "server-only";

import { isWaitDbConfigured, pgQuery, WaitDbConfigError, withPgTransaction, type Queryable } from "@/lib/db/pg";

import { HISTORY_MAX_RANGE_DAYS, singleParam, type HistoryParams } from "./history-range";
import { withComputeSlot } from "./history";
import { HISTORY_MIN_DATE } from "./history-types";
import { buildProvinceRows, SPCLTY_NAMING, SPCLTY_SCHEME, type ProvinceRowsByShift } from "./province-stats";
import {
  loadSpcltyDays,
  loadSpcltyNames,
  loadSpcltyRows,
  loadStdDays,
  loadStdNames,
  loadStdRows,
  readSpcltyMeta,
  readStdMeta,
  type StdMeta,
} from "./std-read";
import {
  PROVINCE_MAX_MONTHS,
  PROVINCIAL_PERIODS,
  provinceGroupsFor,
  type ProvinceBasis,
  type ProvinceDefinition,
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
 * - Rows: ?by=dep = departments (db/022, the province's txt query); else
 *   (default) spclty (db/025 wait.opd_std_spclty_group, as the provincial
 *   dashboard) with ?def=txt (the txt query) or else the manual (default).
 * - A day counts when it has an opd_std_day row (dep) or an
 *   opd_std_spclty_day row (spclty); their group rows are written with it,
 *   in one transaction: never today.
 * - Range: ?month=YYYY-MM (the computed part of that month), or ?from= &
 *   ?to= (at most HISTORY_MAX_RANGE_DAYS days, from HISTORY_MIN_DATE to the
 *   latest computed day); default: the month of the latest computed day.
 * - One computation per rows, definition, range and data version (all three periods), cached
 *   10 min (at most MAX_CACHED ranges), taking a compute slot of history.ts.
 */

const META_TTL_MS = 10_000;
const RESULT_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED = 48;

type Meta = StdMeta;

interface Computed {
  days: number;
  byShift: ProvinceRowsByShift;
}

interface ProvinceStore {
  meta: Partial<Record<ProvinceBasis, { at: number; value: Promise<Meta> }>>;
  results: Map<string, { at: number; value: Computed }>;
  computing: Map<string, Promise<Computed>>;
}

const globalStore = globalThis as unknown as { __waitOpdProvinceStd?: ProvinceStore };
const store: ProvinceStore = (globalStore.__waitOpdProvinceStd ??= { meta: {}, results: new Map(), computing: new Map() });
// a store of an older build (hot reload) has no meta map
store.meta ??= {};

/** Meta of the computed days of the rows (std-read.ts). */
export function readProvinceMeta(db: Queryable, basis: ProvinceBasis = "spclty"): Promise<Meta> {
  return basis === "dep" ? readStdMeta(db) : readSpcltyMeta(db);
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

/**
 * ?shift=am|pm (anything else: ทั้งวัน), ?by=dep (else spclty), ?def=txt (else
 * the manual; dep rows are always the txt query), ?month=YYYY-MM, ?from= /
 * ?to= (checked against the data later).
 */
export function parseProvinceParams(params: HistoryParams): {
  shift: ProvincialPeriodKey;
  basis: ProvinceBasis;
  definition: ProvinceDefinition;
  month: string | null;
  from: string | null;
  to: string | null;
} {
  const shift = singleParam(params.shift);
  const month = singleParam(params.month);
  const from = singleParam(params.from);
  const to = singleParam(params.to);
  const basis: ProvinceBasis = singleParam(params.by) === "dep" ? "dep" : "spclty";
  return {
    shift: PROVINCIAL_PERIODS.find((p) => p.key === shift)?.key ?? "all",
    basis,
    definition: basis === "spclty" && singleParam(params.def) !== "txt" ? "manual" : "txt",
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

const MONTHS_SQL: Record<ProvinceBasis, string> = {
  dep: `SELECT to_char(visit_date, 'YYYY-MM') AS month, count(*)::int AS days
          FROM opd_std_day
         WHERE visit_date >= $1::date
         GROUP BY 1
         ORDER BY 1 DESC`,
  spclty: `SELECT to_char(visit_date, 'YYYY-MM') AS month, count(*)::int AS days
             FROM opd_std_spclty_day
            WHERE visit_date >= $1::date
            GROUP BY 1
            ORDER BY 1 DESC`,
};

/** Months with computed days of the rows in the month select's window, newest first. */
async function loadMonths(db: Queryable, basis: ProvinceBasis, lastDay: string): Promise<ProvinceMonth[]> {
  return db.query<ProvinceMonth>(MONTHS_SQL[basis], [provinceWindowStart(lastDay)]);
}

/** One computation of a range, in one snapshot (the SQL of std-read.ts, shared with /opd/history). */
function compute(basis: ProvinceBasis, definition: ProvinceDefinition, from: string, to: string): Promise<Computed> {
  return withPgTransaction(
    async (tx) => {
      if (basis === "dep") {
        const { days } = await loadStdDays(tx, from, to);
        const rows = await loadStdRows(tx, from, to);
        return { days, byShift: buildProvinceRows(rows, await loadStdNames(tx)) };
      }
      const days = await loadSpcltyDays(tx, from, to);
      const rows = await loadSpcltyRows(tx, from, to, definition);
      return { days, byShift: buildProvinceRows(rows, await loadSpcltyNames(tx), SPCLTY_SCHEME, SPCLTY_NAMING) };
    },
    { snapshot: true },
  );
}

function getMeta(basis: ProvinceBasis): Promise<Meta> {
  const now = Date.now();
  const hit = store.meta[basis];
  if (hit && now - hit.at < META_TTL_MS) return hit.value;
  const value = readProvinceMeta({ query: pgQuery }, basis);
  store.meta[basis] = { at: now, value };
  value.catch(() => {
    if (store.meta[basis]?.value === value) store.meta[basis] = undefined;
  });
  return value;
}

/** The cached computation of these rows, range and version, or one shared computation (a failed one is not kept). */
async function cached(basis: ProvinceBasis, definition: ProvinceDefinition, version: string, from: string, to: string): Promise<Computed> {
  const scope = `${basis}#${version}#`;
  const key = `${scope}${definition}#${from}#${to}`;
  const hit = store.results.get(key);
  if (hit && Date.now() - hit.at < RESULT_TTL_MS) return hit.value;
  const running = store.computing.get(key);
  if (running) return running;
  const value = withComputeSlot(() => compute(basis, definition, from, to))
    .then((result) => {
      store.results.delete(key);
      store.results.set(key, { at: Date.now(), value: result });
      // drop other versions of these rows, then the oldest ranges (a Map keeps insertion order)
      for (const k of [...store.results.keys()]) if (k.startsWith(`${basis}#`) && !k.startsWith(scope)) store.results.delete(k);
      while (store.results.size > MAX_CACHED) store.results.delete(store.results.keys().next().value!);
      return result;
    })
    .finally(() => store.computing.delete(key));
  store.computing.set(key, value);
  return value;
}

const EMPTY_MESSAGE = "ยังไม่มีข้อมูล (คำนวณทุกวันหลังปิดวัน และย้อนหลังด้วยคำสั่ง backfill)";
const EMPTY_SPCLTY_MESSAGE =
  "ยังไม่มีข้อมูลแยกตามสาขา (คำนวณทุกวันหลังปิดวัน และย้อนหลังด้วยคำสั่ง backfill) ดูแบบแยกตามแผนก (เดิม) ได้จากตัวเลือกด้านบน";

/** The tab for the URL parameters. Throws only on database or configuration errors. */
export async function getOpdProvince(params: HistoryParams): Promise<ProvinceResult> {
  if (!isWaitDbConfigured()) throw new WaitDbConfigError("wait database is not configured");
  const p = parseProvinceParams(params);
  const { firstDay, lastDay, version } = await getMeta(p.basis);
  if (!firstDay || !lastDay) {
    const message = p.basis === "spclty" ? EMPTY_SPCLTY_MESSAGE : EMPTY_MESSAGE;
    return { status: "empty", message, basis: p.basis, definition: p.definition, shift: p.shift };
  }
  const { range, notice } = resolveRange(
    p,
    { from: singleParam(params.from), to: singleParam(params.to), month: singleParam(params.month) },
    firstDay,
    lastDay,
  );
  const [months, computed] = await Promise.all([
    loadMonths({ query: pgQuery }, p.basis, lastDay),
    cached(p.basis, p.definition, version, range.from, range.to),
  ]);
  const view = computed.byShift[p.shift];
  return {
    status: "ok",
    notice,
    data: {
      shift: p.shift,
      basis: p.basis,
      definition: p.definition,
      groups: provinceGroupsFor(p.basis, p.shift),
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

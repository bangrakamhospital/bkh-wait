import "server-only";

import { isWaitDbConfigured, pgQuery, WaitDbConfigError, withPgTransaction, type Queryable } from "@/lib/db/pg";

import {
  countDays,
  defaultRequest,
  parseHistoryParams,
  resolvePeriod,
  singleParam,
  type DateRange,
  type HistoryLimits,
  type HistoryParams,
  type HistoryRequest,
} from "./history-range";
import {
  buildLabTat,
  buildPeriod,
  buildStepsFilters,
  publishHistory,
  stepsFilterKey,
  type ClinicGroupRow,
  type HistoryDayRow,
  type HistoryHourRow,
  type LabTatRow,
  type PeriodCells,
  type StepsFilters,
} from "./history-stats";
import {
  HISTORY_MIN_DATE,
  PROVINCIAL_PERIODS,
  STEPS_GROUPS,
  type HistoryStepsFilter,
  type OpdHistory,
  type OpdHistoryResult,
} from "./history-types";
import { SHOWN_BY_CONFIG } from "./shown";

/**
 * OPD waiting-time history (/opd/history, public), read ONLY from PostgreSQL
 * (wait.opd_daily / opd_hourly / opd_daily_clinic_group / opd_daily_lab / opd_clinic_config). Contract:
 * history-types.ts; definitions and suppression: docs/opd-history.md.
 *
 * - Only days where every opd_daily row is finalized (hidden clinics too),
 *   never today. Hidden and merged clinics (shown.ts) appear nowhere else; clinics that closed
 *   since then are kept (his_opd_clinic is not read).
 * - Results are suppressed before they are cached or returned. Every filter
 *   of the service steps (?shift= / ?group=) is computed in one cached result,
 *   each filter suppressed on its own; a request gets the one it asks for.
 * - Public page: results are cached, identical requests share one
 *   computation, and at most MAX_COMPUTING run at once. The others wait
 *   WITHOUT a database connection, so the pool (max 8) stays free for the
 *   live board and the wait does not count against the 15 s statement timeout.
 */

const META_TTL_MS = 10_000;
const RESULT_TTL_MS = 10 * 60 * 1000;
const MAX_RESULTS = 50;
const MAX_COMPUTING = 2;

interface Meta {
  /** null = no finalized day. */
  limits: HistoryLimits | null;
  /** Changes whenever finalized days or opd_clinic_config change. */
  version: string;
  /** Shown clinics (shown.ts) with any row (an unknown ?clinic= is ignored). */
  clinicCodes: string[];
}

/** One computed result with every filter of the service steps (null when not "ok"). */
interface Computed {
  result: OpdHistoryResult;
  filters: StepsFilters | null;
}

interface HistoryStore {
  meta?: { at: number; value: Promise<Meta> };
  /** Finished results by key, least recently used first. */
  results: Map<string, { at: number; value: Computed }>;
  computing: Map<string, Promise<Computed>>;
  running: number;
  waiting: (() => void)[];
}

// Own name since the results hold every steps filter (Computed): a store of the
// older shape (kept by a dev server across a reload) is never read as this one.
const globalStore = globalThis as unknown as { __waitOpdHistoryComputed?: HistoryStore };
const store: HistoryStore = (globalStore.__waitOpdHistoryComputed ??= {
  results: new Map(),
  computing: new Map(),
  running: 0,
  waiting: [],
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * The version covers finalized days only: today's rows change every 5 min.
 * It uses the whole opd_clinic_config content, not its max(updated_at),
 * because staff edit it by SQL and hiding a clinic must always take effect.
 */
export async function readMeta(db: Queryable): Promise<Meta> {
  const [row] = await db.query<{
    min_date: string | null;
    max_date: string | null;
    version: string;
    clinic_codes: string[];
  }>(
    `WITH day AS (
       SELECT visit_date, count(*) AS row_count, max(finalized_at) AS finalized_at,
              max(updated_at) AS updated_at, max(segments_at) AS segments_at,
              max(steps_at) AS steps_at, max(steps_nolab_at) AS steps_nolab_at,
              max(clinic_groups_at) AS clinic_groups_at, max(lab_tat_at) AS lab_tat_at
         FROM opd_daily
        WHERE visit_date >= $1::date AND visit_date < (now() AT TIME ZONE 'Asia/Bangkok')::date
        GROUP BY visit_date
       HAVING bool_and(finalized_at IS NOT NULL)
     )
     SELECT min(visit_date) AS min_date, max(visit_date) AS max_date,
            concat_ws('|', count(*), sum(row_count), max(finalized_at), max(updated_at), max(segments_at),
                      max(steps_at), max(steps_nolab_at), max(clinic_groups_at), max(lab_tat_at),
                      (SELECT md5(coalesce(string_agg(c::text, ',' ORDER BY c.clinic_code), ''))
                         FROM opd_clinic_config c)) AS version,
            ARRAY(SELECT DISTINCT d.clinic_code
                    FROM opd_daily d
                    LEFT JOIN opd_clinic_config c ON c.clinic_code = d.clinic_code
                   WHERE d.visit_date >= $1::date AND ${SHOWN_BY_CONFIG}) AS clinic_codes
       FROM day`,
    [HISTORY_MIN_DATE],
  );
  const { min_date: minDate, max_date: maxDate } = row;
  return {
    limits: minDate && maxDate ? { minDate, maxDate } : null,
    version: row.version,
    clinicCodes: row.clinic_codes,
  };
}

/**
 * opd_daily rows (d) of shown clinics (config: c, shown.ts), days $1..$2, only days
 * where every row is finalized. opd_daily_open_idx (db/005) covers the NOT EXISTS.
 */
export const FINALIZED_ROWS = `
       FROM opd_daily d
       LEFT JOIN opd_clinic_config c ON c.clinic_code = d.clinic_code
      WHERE d.visit_date BETWEEN $1::date AND $2::date
        AND ${SHOWN_BY_CONFIG}
        AND NOT EXISTS (SELECT 1 FROM opd_daily o
                         WHERE o.visit_date = d.visit_date AND o.finalized_at IS NULL)`;

/** Loads one period (within the limits, so never today) and groups it into cells. */
async function loadPeriod(
  tx: Queryable,
  { from, to }: DateRange,
  granularity: OpdHistory["granularity"],
): Promise<PeriodCells> {
  const rows = await tx.query<HistoryDayRow>(
    `SELECT d.visit_date, d.clinic_code,
            coalesce(nullif(btrim(c.display_name), ''), d.clinic_name) AS clinic_name,
            coalesce(c.sort_order, 1000) AS sort_order,
            d.seen, d.seen_with_rx, d.screen_wait_minutes, d.screen_excluded,
            d.rx_wait_minutes, d.rx_excluded, d.segments_at IS NOT NULL AS has_segments,
            d.steps_n, d.step_wait_screen_sec, d.step_screen_sec, d.step_wait_doctor_sec, d.step_doctor_sec,
            d.step_wait_rx_sec, d.steps_at IS NOT NULL AS has_steps,
            d.steps_nolab_n, d.steps_nolab_total_sec,
            coalesce(d.steps_nolab_n IS NOT NULL AND d.steps_nolab_at = d.steps_at, false) AS has_nolab${FINALIZED_ROWS}`,
    [from, to],
  );
  const hours = await tx.query<HistoryHourRow>(
    `SELECT h.clinic_code, h.hour, sum(h.seen) AS seen,
            coalesce(sum(h.screen_wait_sum) FILTER (WHERE d.segments_at IS NOT NULL), 0) AS screen_wait_sum,
            coalesce(sum(h.screen_wait_n) FILTER (WHERE d.segments_at IS NOT NULL), 0) AS screen_wait_n
       FROM opd_hourly h
       JOIN opd_daily d ON d.visit_date = h.visit_date AND d.clinic_code = h.clinic_code
       LEFT JOIN opd_clinic_config c ON c.clinic_code = h.clinic_code
      WHERE h.visit_date BETWEEN $1::date AND $2::date
        AND ${SHOWN_BY_CONFIG}
        AND NOT EXISTS (SELECT 1 FROM opd_daily o
                         WHERE o.visit_date = h.visit_date AND o.finalized_at IS NULL)
      GROUP BY h.clinic_code, h.hour`,
    [from, to],
  );
  return buildPeriod(rows, hours, granularity);
}

/**
 * Per-clinic groups (db/021) of one period, for the filters of the service
 * steps: only days where every opd_daily row is finalized, at least one row
 * is of a shown clinic (as daysWithData), and every row has clinic_groups_at
 * = steps_at, all with the same steps_at; and only group rows computed with
 * those steps (computed_at = steps_at), of shown clinics, on clinic-days
 * with seen > 0 (as StepsCell). Summed per clinic, period, appointment, lab
 * and LX (lab OR xray OR special).
 */
async function loadClinicGroups(tx: Queryable, { from, to }: DateRange) {
  const valid = `
    WITH day AS (
      SELECT d.visit_date, min(d.steps_at) AS steps_at
        FROM opd_daily d
        LEFT JOIN opd_clinic_config c ON c.clinic_code = d.clinic_code
       WHERE d.visit_date BETWEEN $1::date AND $2::date
       GROUP BY d.visit_date
      HAVING bool_and(d.finalized_at IS NOT NULL)
         AND bool_or(${SHOWN_BY_CONFIG})
         AND bool_and(d.steps_at IS NOT NULL AND d.clinic_groups_at IS NOT NULL AND d.clinic_groups_at = d.steps_at)
         AND min(d.steps_at) = max(d.steps_at)
    )`;
  const [count] = await tx.query<{ days: number }>(`${valid} SELECT count(*)::int AS days FROM day`, [from, to]);
  const rows = await tx.query<ClinicGroupRow>(
    `${valid}
     SELECT g.clinic_code, g.period, g.appt, g.lab, (g.lab OR g.xray OR g.special) AS lx,
            sum(g.seen)::int AS seen, sum(g.steps_n)::int AS steps_n,
            sum(g.step_wait_screen_sec) AS step_wait_screen_sec, sum(g.step_screen_sec) AS step_screen_sec,
            sum(g.step_wait_doctor_sec) AS step_wait_doctor_sec, sum(g.step_doctor_sec) AS step_doctor_sec,
            sum(g.step_wait_rx_sec) AS step_wait_rx_sec
       FROM opd_daily_clinic_group g
       JOIN day ON day.visit_date = g.visit_date AND g.computed_at = day.steps_at
       JOIN opd_daily d ON d.visit_date = g.visit_date AND d.clinic_code = g.clinic_code AND d.seen > 0
       LEFT JOIN opd_clinic_config c ON c.clinic_code = g.clinic_code
      WHERE ${SHOWN_BY_CONFIG}
      GROUP BY g.clinic_code, g.period, g.appt, g.lab, (g.lab OR g.xray OR g.special)
      ORDER BY 1, 2, 3, 4, 5`,
    [from, to],
  );
  return { rows, days: count.days };
}

/**
 * Lab and X-ray turnaround (db/020) of one period: the days chosen as for
 * loadClinicGroups, with lab_tat_at = steps_at in every row instead of
 * clinic_groups_at, and only rows computed with those steps (computed_at = steps_at).
 */
async function loadLabTat(tx: Queryable, { from, to }: DateRange) {
  const valid = `
    WITH day AS (
      SELECT d.visit_date, min(d.steps_at) AS steps_at
        FROM opd_daily d
        LEFT JOIN opd_clinic_config c ON c.clinic_code = d.clinic_code
       WHERE d.visit_date BETWEEN $1::date AND $2::date
       GROUP BY d.visit_date
      HAVING bool_and(d.finalized_at IS NOT NULL)
         AND bool_or(${SHOWN_BY_CONFIG})
         AND bool_and(d.steps_at IS NOT NULL AND d.lab_tat_at IS NOT NULL AND d.lab_tat_at = d.steps_at)
         AND min(d.steps_at) = max(d.steps_at)
    )`;
  const [count] = await tx.query<{ days: number }>(`${valid} SELECT count(*)::int AS days FROM day`, [from, to]);
  const sums = ["collect", "process", "total", "xray"]
    .flatMap((k) => ["n", "sec", "over60", "over120", "dropped"].map((f) => `sum(l.${k}_${f}) AS ${k}_${f}`))
    .join(", ");
  const rows = await tx.query<LabTatRow>(
    `${valid}
     SELECT l.period, l.appt, sum(l.lab_visits) AS lab_visits, sum(l.xray_visits) AS xray_visits, ${sums}
       FROM opd_daily_lab l
       JOIN day ON day.visit_date = l.visit_date AND l.computed_at = day.steps_at
      GROUP BY l.period, l.appt
      ORDER BY l.period, l.appt`,
    [from, to],
  );
  return buildLabTat(rows, count.days);
}

const granularityOf = ({ from, to }: DateRange): OpdHistory["granularity"] =>
  countDays(from, to) <= 62 ? "day" : "month";

/**
 * Computes one result. Reads the limits again inside the snapshot, so
 * limits, period and rows agree even when a day is finalized meanwhile.
 */
function compute(request: HistoryRequest, clinicCode: string | null): Promise<Computed> {
  return withPgTransaction(
    async (tx): Promise<Computed> => {
      const { limits } = await readMeta(tx);
      if (!limits) return { result: emptyResult(), filters: null };
      const resolved = resolvePeriod(request, limits);
      if (!resolved.ok) return { result: invalidResult(resolved.message, limits), filters: null };

      const { period, previous } = resolved;
      const granularity = granularityOf(period);
      const current = await loadPeriod(tx, period, granularity);
      const before = previous && (await loadPeriod(tx, previous, granularityOf(previous)));
      const groups = await loadClinicGroups(tx, period);
      // never changes the default table (decided by buildPeriod alone)
      const filters = buildStepsFilters(current, groups.rows, groups.days);
      const labTat = await loadLabTat(tx, period);
      const result: OpdHistoryResult = {
        status: "ok",
        data: {
          period,
          ...limits,
          daysInPeriod: countDays(period.from, period.to),
          previous: previous && before && {
            ...previous,
            daysWithData: before.all.total.days.size,
            daysWithoutSegments: before.daysWithoutSegments,
          },
          granularity,
          stepsFilter: { shift: "all", group: "all", isDefault: true, daysWithGroups: filters.daysWithGroups },
          labTat,
          ...publishHistory(current, before, clinicCode),
        },
      };
      return { result, filters };
    },
    { snapshot: true },
  );
}

/** The steps filter of ?shift= / ?group=; an unknown value means ทั้งวัน / ทั้งหมด. */
export function parseStepsFilter(params: HistoryParams): Pick<HistoryStepsFilter, "shift" | "group"> {
  const shift = singleParam(params.shift);
  const group = singleParam(params.group);
  return {
    shift: PROVINCIAL_PERIODS.find((p) => p.key === shift)?.key ?? "all",
    group: STEPS_GROUPS.find((g) => g.key === group)?.key ?? "all",
  };
}

/**
 * The result with the service steps of one filter. The default filter is
 * the cached result itself; otherwise a copy (the cached one is shared).
 */
function withStepsFilter(
  { result, filters }: Computed,
  { shift, group }: Pick<HistoryStepsFilter, "shift" | "group">,
): OpdHistoryResult {
  const slice = filters?.slices.get(stepsFilterKey(shift, group));
  if (result.status !== "ok" || !filters || !slice) return result;
  const { data } = result;
  return {
    status: "ok",
    data: {
      ...data,
      stepsFilter: { shift, group, isDefault: false, daysWithGroups: filters.daysWithGroups },
      totals: { ...data.totals, ...slice.totals },
      clinics: data.clinics.map((c) => ({ ...c, ...slice.clinics.get(c.clinicCode) })),
    },
  };
}

export const emptyResult = () => ({
  status: "empty" as const,
  message: "ยังไม่มีข้อมูลย้อนหลังที่ปิดยอดแล้ว",
});

const invalidResult = (message: string, limits: HistoryLimits | null): OpdHistoryResult => ({
  status: "invalid",
  message,
  minDate: limits?.minDate ?? null,
  maxDate: limits?.maxDate ?? null,
});

// ---------------------------------------------------------------------------
// Caching and load limits
// ---------------------------------------------------------------------------

/** Limits and data version, memoised for 10 s (new data or a newly hidden clinic shows after that). */
function getMeta(): Promise<Meta> {
  const now = Date.now();
  if (store.meta && now - store.meta.at < META_TTL_MS) return store.meta.value;
  const value = readMeta({ query: pgQuery });
  store.meta = { at: now, value };
  value.catch(() => {
    if (store.meta?.value === value) store.meta = undefined;
  });
  return value;
}

/**
 * Runs at most MAX_COMPUTING tasks at once, the others wait in order.
 * Shared with the staff-only origins (origins.ts); it keeps no results.
 */
export async function withComputeSlot<T>(task: () => Promise<T>): Promise<T> {
  if (store.running < MAX_COMPUTING) store.running++;
  else await new Promise<void>((resolve) => store.waiting.push(resolve)); // takes over a finished task's slot
  try {
    return await task();
  } finally {
    const next = store.waiting.shift();
    if (next) next();
    else store.running--;
  }
}

function saveResult(key: string, value: Computed): void {
  store.results.delete(key);
  store.results.set(key, { at: Date.now(), value });
  for (const oldest of store.results.keys()) {
    if (store.results.size <= MAX_RESULTS) break;
    store.results.delete(oldest);
  }
}

/** Cached result, or one shared computation (a failed one is not kept). */
async function cached(key: string, task: () => Promise<Computed>): Promise<Computed> {
  const hit = store.results.get(key);
  if (hit && Date.now() - hit.at < RESULT_TTL_MS) {
    store.results.delete(key); // move to the end: most recently used
    store.results.set(key, hit);
    return hit.value;
  }
  let pending = store.computing.get(key);
  if (!pending) {
    pending = withComputeSlot(task)
      .then((value) => {
        saveResult(key, value);
        return value;
      })
      .finally(() => store.computing.delete(key));
    store.computing.set(key, pending);
  }
  return pending;
}

/**
 * History for the URL parameters of /opd/history. Bad parameters give
 * "invalid" and no data "empty" (an unknown ?shift= / ?group= is ignored);
 * throws only on database or configuration errors. The result is shared
 * between requests: do not change it.
 */
export async function getOpdHistory(params: HistoryParams): Promise<OpdHistoryResult> {
  if (!isWaitDbConfigured()) throw new WaitDbConfigError("wait database is not configured");
  const parsed = parseHistoryParams(params);
  const { limits, version, clinicCodes } = await getMeta();
  if (!parsed.ok) return invalidResult(parsed.message, limits);
  if (!limits) return emptyResult();

  const request = parsed.request ?? defaultRequest(limits);
  // Checked here too, so requests without data never take a cache entry.
  const resolved = resolvePeriod(request, limits);
  if (!resolved.ok) return invalidResult(resolved.message, limits);

  const clinic = singleParam(params.clinic);
  const clinicCode = clinic && clinicCodes.includes(clinic) ? clinic : null;
  const key = [version, request.mode, request.from, request.to, clinicCode ?? ""].join(" ");
  return withStepsFilter(await cached(key, () => compute(request, clinicCode)), parseStepsFilter(params));
}

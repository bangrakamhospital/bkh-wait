import "server-only";

import { pgQuery, withPgTransaction } from "@/lib/db/pg";

import { withComputeSlot } from "./history";
import type { HistoryStd, HistoryStdLine } from "./history-std-types";
import type { HistoryStepsFilter } from "./history-types";
import { buildProvinceRows, type ProvinceRowsByShift } from "./province-stats";
import type { ProvinceGroupKey, ProvinceRow } from "./province-types";
import { loadStdDays, loadStdNames, loadStdRows, loadStdTrendRows, readStdMeta, type StdMeta } from "./std-read";

/**
 * The standard-query part of /opd/history (db/022), read ONLY from
 * PostgreSQL with the SQL of std-read.ts and summed / suppressed by
 * buildProvinceRows() of the แบบจังหวัด tab, so a department and period show
 * the same numbers on both pages. Each department, the hospital and each
 * trend point is a row of its own (suppression per row and shift); the
 * page's group (?group=) picks one of the five cells of the row.
 * Days without standard figures are only counted ("มีข้อมูล X จาก Y วัน"):
 * nothing of the older definitions is mixed in.
 * One computation per period and data version (all shifts), cached 10 min.
 */

const META_TTL_MS = 10_000;
const RESULT_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED = 48;

interface Computed {
  days: number;
  byShift: ProvinceRowsByShift;
  trend: ProvinceRowsByShift;
  trendDays: Map<string, number>;
}

interface Store {
  meta?: { at: number; value: Promise<StdMeta> };
  results: Map<string, { at: number; value: Computed }>;
  computing: Map<string, Promise<Computed>>;
}

const globalStore = globalThis as unknown as { __waitOpdHistoryStd?: Store };
const store: Store = (globalStore.__waitOpdHistoryStd ??= { results: new Map(), computing: new Map() });

function getMeta(): Promise<StdMeta> {
  const now = Date.now();
  if (store.meta && now - store.meta.at < META_TTL_MS) return store.meta.value;
  const value = readStdMeta({ query: pgQuery });
  store.meta = { at: now, value };
  value.catch(() => {
    if (store.meta?.value === value) store.meta = undefined;
  });
  return value;
}

function compute(from: string, to: string, granularity: "day" | "month"): Promise<Computed> {
  return withPgTransaction(
    async (tx) => {
      const { days, byBucket } = await loadStdDays(tx, from, to, granularity);
      const names = await loadStdNames(tx);
      const byShift = buildProvinceRows(await loadStdRows(tx, from, to), names);
      const trend = buildProvinceRows(await loadStdTrendRows(tx, from, to, granularity), new Map());
      return { days, byShift, trend, trendDays: byBucket };
    },
    { snapshot: true },
  );
}

async function cached(version: string, from: string, to: string, granularity: "day" | "month"): Promise<Computed> {
  const key = `${version}#${from}#${to}#${granularity}`;
  const hit = store.results.get(key);
  if (hit && Date.now() - hit.at < RESULT_TTL_MS) return hit.value;
  const running = store.computing.get(key);
  if (running) return running;
  const value = withComputeSlot(() => compute(from, to, granularity))
    .then((result) => {
      store.results.delete(key);
      store.results.set(key, { at: Date.now(), value: result });
      for (const k of [...store.results.keys()]) if (!k.startsWith(`${version}#`)) store.results.delete(k);
      while (store.results.size > MAX_CACHED) store.results.delete(store.results.keys().next().value!);
      return result;
    })
    .finally(() => store.computing.delete(key));
  store.computing.set(key, value);
  return value;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * The standard figures of from..to for the page's filter, or null when db/022
 * has no computed day at all. Throws only on database errors.
 */
export async function getOpdHistoryStd(
  from: string,
  to: string,
  granularity: "day" | "month",
  filter: Pick<HistoryStepsFilter, "shift" | "group">,
): Promise<HistoryStd | null> {
  const meta = await getMeta();
  if (!meta.firstDay) return null;
  const c = await cached(meta.version, from, to, granularity);
  const cellKey: ProvinceGroupKey = filter.group === "all" ? "total" : filter.group;
  const line = (r: ProvinceRow, name: string, days: number): HistoryStdLine => ({ key: r.key, name, days, cell: r.cells[cellKey] });
  const view = c.byShift[filter.shift];
  return {
    from,
    to,
    shift: filter.shift,
    group: filter.group,
    days: c.days,
    calendarDays: daysBetween(from, to) + 1,
    granularity,
    total: line(view.total, "รวมทุกแผนก", c.days),
    departments: view.rows.map((r) => line(r, r.name, c.days)),
    trend: c.trend[filter.shift].rows.map((r) => line(r, r.key, c.trendDays.get(r.key) ?? 0)),
    negatives: view.negatives,
    values: view.values,
  };
}

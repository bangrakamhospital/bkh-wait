import { HISTORY_MIN_N } from "./history-types";
import {
  PROVINCE_GROUPS,
  PROVINCE_MEASURES,
  PROVINCIAL_PERIODS,
  type ProvinceCell,
  type ProvinceGroupKey,
  type ProvinceMeasureKey,
  type ProvinceRow,
  type ProvincialPeriodKey,
} from "./province-types";

/**
 * Statistics and suppression of the "แบบจังหวัด" tab (pure), on the sums of
 * db/022 (the province's standard query). Definitions and rules:
 * docs/opd-history.md "แท็บแบบจังหวัด".
 *
 * buildProvinceRows() adds up the group sums of a range per department (and
 * for all departments), for the three periods, decides which cells are
 * hidden (each row and period on its own, suppressProvinceRow) and publishes
 * the cells. Averages are the province's: sum of the values / their count
 * (NULL skipped, negative values kept).
 */

/** opd_std_group of a range summed per department, period, appointment and lab / X-ray (offsite added up). */
export interface ProvinceGroupRow {
  dep_code: string;
  period: "AM" | "PM";
  appt: boolean;
  lab_xray: boolean;
  visits: number;
  screen_n: number;
  screen_sec: number;
  doctor_n: number;
  doctor_sec: number;
  drug_n: number;
  drug_sec: number;
  total_n: number;
  total_sec: number;
  /** Negative values of the four measures together (data quality note). */
  neg: number;
}

type Split = Exclude<ProvinceGroupKey, "total">;

/** The group (a line of PROVINCE_GROUPS other than ทั้งหมด) of a group row. */
export function provinceGroupOf(r: Pick<ProvinceGroupRow, "appt" | "lab_xray">): Split {
  if (r.appt) return r.lab_xray ? "apptLx" : "appt";
  return r.lab_xray ? "walkInLx" : "walkIn";
}

const GROUP_KEYS = PROVINCE_GROUPS.map((g) => g.key);
const SPLIT_KEYS = GROUP_KEYS.filter((g): g is Split => g !== "total");
const MEASURE_KEYS = PROVINCE_MEASURES.map((m) => m.key);
const PERIOD_KEYS = PROVINCIAL_PERIODS.map((p) => p.key);

class Sums {
  visits = 0;
  neg = 0;
  n: Record<ProvinceMeasureKey, number> = { screen: 0, doctor: 0, drug: 0, total: 0 };
  sec: Record<ProvinceMeasureKey, number> = { screen: 0, doctor: 0, drug: 0, total: 0 };

  add(r: ProvinceGroupRow): void {
    this.visits += r.visits;
    this.neg += r.neg;
    for (const m of MEASURE_KEYS) {
      this.n[m] += r[`${m}_n`];
      this.sec[m] += r[`${m}_sec`];
    }
  }
}

type Groups<T> = Record<ProvinceGroupKey, T>;
type Periods<T> = Record<ProvincialPeriodKey, Groups<T>>;

const makePeriods = (): Periods<Sums> =>
  Object.fromEntries(
    PERIOD_KEYS.map((p) => [p, Object.fromEntries(GROUP_KEYS.map((g) => [g, new Sums()])) as Groups<Sums>]),
  ) as Periods<Sums>;

function addRow(periods: Periods<Sums>, r: ProvinceGroupRow): void {
  for (const p of ["all", r.period === "AM" ? "am" : "pm"] as const) {
    periods[p][provinceGroupOf(r)].add(r);
    periods[p].total.add(r);
  }
}

/**
 * One list of suppression: the four groups and their total (ทั้งหมด).
 *   1. a cell is hidden when `forced`, or with 1..HISTORY_MIN_N-1 values
 *      (0 is empty, never hidden);
 *   2. when the total is shown and exactly one group is hidden, the
 *      smallest other non-empty group is hidden too (else the total minus
 *      the shown groups would give it away); of equal ones the first in
 *      PROVINCE_GROUPS order. The total is never hidden by this rule.
 * -> hidden per group.
 */
export function suppressList(n: Groups<number>, forced: Groups<boolean>): Groups<boolean> {
  const hidden = Object.fromEntries(GROUP_KEYS.map((g) => [g, forced[g] || (n[g] > 0 && n[g] < HISTORY_MIN_N)])) as Groups<boolean>;
  if (hidden.total) return hidden;
  if (SPLIT_KEYS.filter((g) => hidden[g]).length !== 1) return hidden;
  let partner: Split | null = null;
  for (const g of SPLIT_KEYS) {
    if (n[g] > 0 && !hidden[g] && (partner === null || n[g] < n[partner])) partner = g;
  }
  if (partner) hidden[partner] = true;
  return hidden;
}

const NONE = Object.fromEntries(GROUP_KEYS.map((g) => [g, false])) as Groups<boolean>;

/**
 * Small-cell suppression of ONE row (a department or all of them) and ONE
 * period: first the visits of the five cells (suppressList); a hidden cell
 * hides all its measures. Then each measure on its own list, over the counts
 * of its values, with the hidden cells forced (a measure average over 1-4
 * values is hidden, and so is a partner of it). Nothing links rows,
 * periods or ranges (accepted leftover risk: docs/opd-history.md).
 */
export function suppressProvinceRow(g: Groups<Sums>): { cell: Groups<boolean>; measure: Record<ProvinceMeasureKey, Groups<boolean>> } {
  const cell = suppressList(Object.fromEntries(GROUP_KEYS.map((k) => [k, g[k].visits])) as Groups<number>, NONE);
  const measure = Object.fromEntries(
    MEASURE_KEYS.map((m) => [m, suppressList(Object.fromEntries(GROUP_KEYS.map((k) => [k, g[k].n[m]])) as Groups<number>, cell)]),
  ) as Record<ProvinceMeasureKey, Groups<boolean>>;
  return { cell, measure };
}

/** Average minutes with two decimals from a sum of seconds over n > 0 values. */
const avg2 = (seconds: number, n: number): number => Math.round((seconds / n / 60) * 100) / 100;

function publishRow(key: string, name: string, periods: Periods<Sums>, shift: ProvincialPeriodKey): ProvinceRow {
  const g = periods[shift];
  const { cell, measure } = suppressProvinceRow(g);
  const cells = Object.fromEntries(
    GROUP_KEYS.map((k) => {
      const s = g[k];
      const c: ProvinceCell = {
        visits: cell[k] ? null : s.visits,
        suppressed: cell[k],
        measures: Object.fromEntries(
          MEASURE_KEYS.map((m) => {
            const hidden = measure[m][k];
            return [m, { n: hidden ? null : s.n[m], avg: hidden || s.n[m] === 0 ? null : avg2(s.sec[m], s.n[m]), suppressed: hidden }];
          }),
        ) as ProvinceCell["measures"],
      };
      return [k, c];
    }),
  ) as Groups<ProvinceCell>;
  return { key, name, cells };
}

/** Every row of a range for every period (cached per range and data version). */
export type ProvinceRowsByShift = Record<ProvincialPeriodKey, { total: ProvinceRow; rows: ProvinceRow[]; negatives: number; values: number }>;

/**
 * rows: the group sums of the range (any order); names: dep_code -> name.
 * Departments are ordered by code (the province's names start with the code).
 */
export function buildProvinceRows(rows: readonly ProvinceGroupRow[], names: ReadonlyMap<string, string>): ProvinceRowsByShift {
  const all = makePeriods();
  const byDep = new Map<string, Periods<Sums>>();
  for (const r of rows) {
    let d = byDep.get(r.dep_code);
    if (!d) byDep.set(r.dep_code, (d = makePeriods()));
    addRow(d, r);
    addRow(all, r);
  }
  const deps = [...byDep.keys()].sort((a, b) => a.localeCompare(b));
  return Object.fromEntries(
    PERIOD_KEYS.map((p) => [
      p,
      {
        total: publishRow("all", "รวมทุกแผนก", all, p),
        negatives: all[p].total.neg,
        values: MEASURE_KEYS.reduce((n, m) => n + all[p].total.n[m], 0),
        rows: deps
          .filter((d) => byDep.get(d)![p].total.visits > 0)
          .map((d) => publishRow(d, names.get(d) ?? `แผนก ${d}`, byDep.get(d)!, p)),
      },
    ]),
  ) as ProvinceRowsByShift;
}

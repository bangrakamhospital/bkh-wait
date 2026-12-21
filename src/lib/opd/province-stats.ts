import { HISTORY_MIN_N } from "./history-types";
import {
  PROVINCE_GROUPS,
  PROVINCE_MEASURES,
  PROVINCIAL_PERIODS,
  SPCLTY_GROUPS,
  type ProvinceCell,
  type ProvinceMeasureKey,
  type ProvinceRow,
  type ProvincialPeriodKey,
} from "./province-types";

/**
 * Statistics and suppression of the "แบบจังหวัด" tab (pure), on the sums of
 * db/022 (the province's standard query, rows = departments) or db/025 (the
 * same visits by spclty). Definitions and rules: docs/opd-history.md
 * "แท็บแบบจังหวัด".
 *
 * buildProvinceRows() adds up the group sums of a range per row (and for all
 * rows), for the three periods, decides which cells are hidden (each row and
 * period on its own, suppressProvinceRow) and publishes the cells. Averages
 * are the province's: sum of the values / their count (NULL skipped,
 * negative values kept). A GroupScheme says which lines a row has.
 */

/**
 * Group sums of a range per row code, period, appointment and extra test.
 * db/022: per department, lab_xray = have_lab_xray. db/025 (std-read.ts
 * loadSpcltyRows): per spclty, lab_xray = the definition's extra test, drug /
 * total of the definition.
 */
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

/** The lines of a row: their keys in order ("total" last), and the line of a group row. */
export interface GroupScheme {
  keys: readonly string[];
  groupOf(r: Pick<ProvinceGroupRow, "appt" | "lab_xray" | "period">): string;
}

/** The group (a line of PROVINCE_GROUPS other than ทั้งหมด) of a group row. */
export function provinceGroupOf(r: Pick<ProvinceGroupRow, "appt" | "lab_xray">): "appt" | "apptLx" | "walkIn" | "walkInLx" {
  if (r.appt) return r.lab_xray ? "apptLx" : "appt";
  return r.lab_xray ? "walkInLx" : "walkIn";
}

/** The manual's patient_group A1-A4 / W1-W4 of a group row (lab_xray = the extra test). */
export function spcltyGroupOf(r: Pick<ProvinceGroupRow, "appt" | "lab_xray" | "period">): string {
  const n = r.lab_xray ? (r.period === "AM" ? 3 : 4) : r.period === "AM" ? 1 : 2;
  return `${r.appt ? "A" : "W"}${n}`;
}

/** db/022 rows (departments): five lines. */
export const DEP_SCHEME: GroupScheme = { keys: PROVINCE_GROUPS.map((g) => g.key), groupOf: provinceGroupOf };

/** db/025 rows (spclty): A1-A4, W1-W4 and the total. */
export const SPCLTY_SCHEME: GroupScheme = { keys: SPCLTY_GROUPS.map((g) => g.key), groupOf: spcltyGroupOf };

const TOTAL = "total";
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

type Groups<T> = Record<string, T>;
type Periods<T> = Record<ProvincialPeriodKey, Groups<T>>;

const byKey = <T>(keys: readonly string[], f: (k: string) => T): Groups<T> => Object.fromEntries(keys.map((k) => [k, f(k)]));

const makePeriods = (scheme: GroupScheme): Periods<Sums> =>
  Object.fromEntries(PERIOD_KEYS.map((p) => [p, byKey(scheme.keys, () => new Sums())])) as Periods<Sums>;

function addRow(periods: Periods<Sums>, r: ProvinceGroupRow, scheme: GroupScheme): void {
  for (const p of ["all", r.period === "AM" ? "am" : "pm"] as const) {
    periods[p][scheme.groupOf(r)].add(r);
    periods[p][TOTAL].add(r);
  }
}

/**
 * One list of suppression: the groups of a row and their total (ทั้งหมด).
 *   1. a cell is hidden when `forced`, or with 1..HISTORY_MIN_N-1 values
 *      (0 is empty, never hidden);
 *   2. when the total is shown and exactly one group is hidden, the
 *      smallest other non-empty group is hidden too (else the total minus
 *      the shown groups would give it away); of equal ones the first in
 *      `keys` order. The total is never hidden by this rule.
 * keys: the lines in order with "total" (default: PROVINCE_GROUPS).
 * -> hidden per group.
 */
export function suppressList(n: Groups<number>, forced: Groups<boolean>, keys: readonly string[] = DEP_SCHEME.keys): Groups<boolean> {
  const split = keys.filter((g) => g !== TOTAL);
  const hidden = byKey(keys, (g) => forced[g] === true || (n[g] > 0 && n[g] < HISTORY_MIN_N));
  if (hidden[TOTAL]) return hidden;
  if (split.filter((g) => hidden[g]).length !== 1) return hidden;
  let partner: string | null = null;
  for (const g of split) {
    if (n[g] > 0 && !hidden[g] && (partner === null || n[g] < n[partner])) partner = g;
  }
  if (partner) hidden[partner] = true;
  return hidden;
}

/**
 * Small-cell suppression of ONE row (a department / spclty or all of them)
 * and ONE period: first the visits of the cells (suppressList); a hidden cell
 * hides all its measures. Then each measure on its own list, over the counts
 * of its values, with the hidden cells forced (a measure average over 1-4
 * values is hidden, and so is a partner of it). Nothing links rows,
 * periods or ranges (accepted leftover risk: docs/opd-history.md).
 */
export function suppressProvinceRow(
  g: Groups<Sums>,
  keys: readonly string[] = DEP_SCHEME.keys,
): { cell: Groups<boolean>; measure: Record<ProvinceMeasureKey, Groups<boolean>> } {
  const none = byKey(keys, () => false);
  const cell = suppressList(byKey(keys, (k) => g[k].visits), none, keys);
  const measure = Object.fromEntries(
    MEASURE_KEYS.map((m) => [m, suppressList(byKey(keys, (k) => g[k].n[m]), cell, keys)]),
  ) as Record<ProvinceMeasureKey, Groups<boolean>>;
  return { cell, measure };
}

/** Average minutes with two decimals from a sum of seconds over n > 0 values. */
const avg2 = (seconds: number, n: number): number => Math.round((seconds / n / 60) * 100) / 100;

function publishRow(key: string, name: string, periods: Periods<Sums>, shift: ProvincialPeriodKey, keys: readonly string[]): ProvinceRow {
  const g = periods[shift];
  const { cell, measure } = suppressProvinceRow(g, keys);
  const cells = byKey(keys, (k): ProvinceCell => {
    const s = g[k];
    return {
      visits: cell[k] ? null : s.visits,
      suppressed: cell[k],
      measures: Object.fromEntries(
        MEASURE_KEYS.map((m) => {
          const hidden = measure[m][k];
          return [m, { n: hidden ? null : s.n[m], avg: hidden || s.n[m] === 0 ? null : avg2(s.sec[m], s.n[m]), suppressed: hidden }];
        }),
      ) as ProvinceCell["measures"],
    };
  });
  return { key, name, cells };
}

/** Every row of a range for every period (cached per range and data version). */
export type ProvinceRowsByShift = Record<ProvincialPeriodKey, { total: ProvinceRow; rows: ProvinceRow[]; negatives: number; values: number }>;

/** Names of a scheme's rows: the total row, and a row whose code has no name. */
export interface RowNaming {
  total: string;
  fallback(code: string): string;
}

const DEP_NAMING: RowNaming = { total: "รวมทุกแผนก", fallback: (c) => `แผนก ${c}` };
export const SPCLTY_NAMING: RowNaming = { total: "รวมทุกสาขา", fallback: (c) => `สาขา ${c}` };

/**
 * rows: the group sums of the range (any order); names: code -> name.
 * Rows are ordered by code (the province's department names start with the
 * code; spclty codes are the province's opd_code).
 */
export function buildProvinceRows(
  rows: readonly ProvinceGroupRow[],
  names: ReadonlyMap<string, string>,
  scheme: GroupScheme = DEP_SCHEME,
  naming: RowNaming = DEP_NAMING,
): ProvinceRowsByShift {
  const all = makePeriods(scheme);
  const byCode = new Map<string, Periods<Sums>>();
  for (const r of rows) {
    let d = byCode.get(r.dep_code);
    if (!d) byCode.set(r.dep_code, (d = makePeriods(scheme)));
    addRow(d, r, scheme);
    addRow(all, r, scheme);
  }
  const codes = [...byCode.keys()].sort((a, b) => a.localeCompare(b));
  return Object.fromEntries(
    PERIOD_KEYS.map((p) => [
      p,
      {
        total: publishRow("all", naming.total, all, p, scheme.keys),
        negatives: all[p][TOTAL].neg,
        values: MEASURE_KEYS.reduce((n, m) => n + all[p][TOTAL].n[m], 0),
        rows: codes
          .filter((d) => byCode.get(d)![p][TOTAL].visits > 0)
          .map((d) => publishRow(d, names.get(d) ?? naming.fallback(d), byCode.get(d)!, p, scheme.keys)),
      },
    ]),
  ) as ProvinceRowsByShift;
}

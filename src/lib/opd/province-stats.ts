import { suppress, type SuppressionCell, type SuppressionList } from "./history-stats";
import {
  PROVINCE_GROUPS,
  PROVINCE_MAX_MONTHS,
  PROVINCIAL_PERIODS,
  type ProvinceCell,
  type ProvinceGroupKey,
  type ProvinceMonth,
  type ProvinceRow,
  type ProvinceView,
  type ProvincialPeriodKey,
} from "./province-types";

/**
 * Statistics and suppression of the "แบบจังหวัด" tab (pure). Definitions and
 * rules: docs/opd-history.md "แท็บแบบจังหวัด".
 *
 * buildProvince() sums the hospital-wide groups (db/019) of every valid day
 * of the window into days, months and the whole window, for the three
 * periods and the five groups, decides which cells are hidden for ALL of
 * them at once, and publishes every cell. provinceView() then picks what one
 * request shows; it never computes anything, so every request of the same
 * data version sees the same hidden cells.
 */

/** opd_daily_group of one valid day summed per period, appointment and LX (lab OR xray OR special). */
export interface ProvinceGroupRow {
  visit_date: string;
  period: "AM" | "PM";
  appt: boolean;
  lx: boolean;
  seen: number;
  steps_n: number;
  step_wait_screen_sec: number;
  step_wait_doctor_sec: number;
  step_wait_rx_sec: number;
}

/** A finalized day of the window with a shown clinic; valid = its groups were computed with its steps. */
export interface ProvinceDay {
  visit_date: string;
  valid: boolean;
}

/** The group (a line of PROVINCE_GROUPS other than รวม) of a group row. */
export function provinceGroupOf(r: Pick<ProvinceGroupRow, "appt" | "lx">): Exclude<ProvinceGroupKey, "total"> {
  if (r.appt) return r.lx ? "apptLx" : "appt";
  return r.lx ? "walkInLx" : "walkIn";
}

/** First day of the window: the month of `lastDay` and the PROVINCE_MAX_MONTHS - 1 months before it. */
export function provinceWindowStart(lastDay: string): string {
  const [y, m] = lastDay.split("-").map(Number);
  const index = y * 12 + (m - 1) - (PROVINCE_MAX_MONTHS - 1);
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

class Sums implements SuppressionCell {
  n = 0;
  hidden = false;
  seen = 0;
  waitScreen = 0;
  waitDoctor = 0;
  waitRx = 0;

  add(r: ProvinceGroupRow): void {
    this.seen += r.seen;
    this.n += r.steps_n;
    this.waitScreen += r.step_wait_screen_sec;
    this.waitDoctor += r.step_wait_doctor_sec;
    this.waitRx += r.step_wait_rx_sec;
  }
}

type Groups<T> = Record<ProvinceGroupKey, T>;
type Periods<T> = Record<ProvincialPeriodKey, Groups<T>>;

interface Scope {
  key: string;
  days: number;
  daysWithData: number;
  periods: Periods<Sums>;
}

const GROUP_KEYS = PROVINCE_GROUPS.map((g) => g.key);
const PERIOD_KEYS = PROVINCIAL_PERIODS.map((p) => p.key);

function makeScope(key: string): Scope {
  const groups = () => Object.fromEntries(GROUP_KEYS.map((g) => [g, new Sums()])) as Groups<Sums>;
  return {
    key,
    days: 0,
    daysWithData: 0,
    periods: Object.fromEntries(PERIOD_KEYS.map((p) => [p, groups()])) as Periods<Sums>,
  };
}

function addRow(scope: Scope, r: ProvinceGroupRow): void {
  for (const p of ["all", r.period === "AM" ? "am" : "pm"] as const) {
    scope.periods[p][provinceGroupOf(r)].add(r);
    scope.periods[p].total.add(r);
  }
}

/** Within one scope: each period: รวม = the 4 groups; each group (and รวม): ทั้งวัน = เช้า + บ่าย. */
function scopeLists(s: Scope): SuppressionList[] {
  const groups = GROUP_KEYS.filter((g) => g !== "total");
  return [
    ...PERIOD_KEYS.map((p) => ({ total: s.periods[p].total, cells: groups.map((g) => s.periods[p][g]) })),
    ...GROUP_KEYS.map((g) => ({ total: s.periods.all[g], cells: [s.periods.am[g], s.periods.pm[g]] })),
  ];
}

/** Between scopes: each period and group of the parent = the sum of the same cell of its children. */
function childLists(parent: Scope, children: readonly Scope[]): SuppressionList[] {
  return PERIOD_KEYS.flatMap((p) =>
    GROUP_KEYS.map((g) => ({ total: parent.periods[p][g], cells: children.map((c) => c.periods[p][g]) })),
  );
}

/** Average minutes with one decimal from a sum of seconds over n > 0 visits. */
const avg1 = (seconds: number, n: number): number => Math.round((seconds / n / 60) * 10) / 10;

export function publishProvinceCell(c: Sums): ProvinceCell {
  const empty = { waitScreen: null, waitDoctor: null, waitRx: null, total: null };
  if (c.hidden) return { n: null, seen: c.seen, ...empty, suppressed: true };
  if (c.n === 0) return { n: 0, seen: c.seen, ...empty, suppressed: false };
  return {
    n: c.n,
    seen: Math.max(c.seen, c.n),
    waitScreen: avg1(c.waitScreen, c.n),
    waitDoctor: avg1(c.waitDoctor, c.n),
    waitRx: avg1(c.waitRx, c.n),
    total: avg1(c.waitScreen + c.waitDoctor + c.waitRx, c.n),
    suppressed: false,
  };
}

type PublishedScope = Omit<ProvinceRow, "cells"> & { periods: Periods<ProvinceCell> };

const publishScope = (s: Scope): PublishedScope => ({
  key: s.key,
  days: s.days,
  daysWithData: s.daysWithData,
  periods: Object.fromEntries(
    PERIOD_KEYS.map((p) => [p, Object.fromEntries(GROUP_KEYS.map((g) => [g, publishProvinceCell(s.periods[p][g])]))]),
  ) as Periods<ProvinceCell>,
});

/** Every published cell of one data version (cached and shared: do not change it). */
export interface ProvinceComputed {
  /** Months with valid days, newest first. */
  months: ProvinceMonth[];
  firstDay: string;
  lastDay: string;
  all: PublishedScope;
  byMonth: Map<string, { month: PublishedScope; days: PublishedScope[] }>;
}

/**
 * Sums, suppresses (HISTORY_MIN_N, suppress() of history-stats) and
 * publishes the window. Lists, all decided together, so that no hidden cell
 * can be found by subtraction from what any request of this result shows:
 *   every day, month and the window: each period: รวม = the 4 groups;
 *     each group and รวม: ทั้งวัน = เช้า + บ่าย;
 *   each month: every period and group = the sum of its days;
 *   the window: every period and group = the sum of its months.
 * `days`: the finalized days of the window (valid or not, any order);
 * `rows`: the group rows of the valid days. Returns null without a valid day.
 */
export function buildProvince(days: readonly ProvinceDay[], rows: readonly ProvinceGroupRow[]): ProvinceComputed | null {
  const sorted = [...days].sort((a, b) => a.visit_date.localeCompare(b.visit_date));
  const valid = sorted.filter((d) => d.valid);
  if (valid.length === 0) return null;

  const all = makeScope("all");
  const months = new Map<string, { scope: Scope; days: Map<string, Scope> }>();
  for (const d of sorted) {
    const ym = d.visit_date.slice(0, 7);
    let month = months.get(ym);
    if (!month) months.set(ym, (month = { scope: makeScope(ym), days: new Map() }));
    month.scope.daysWithData++;
    all.daysWithData++;
    if (!d.valid) continue;
    month.scope.days++;
    all.days++;
    const day = makeScope(d.visit_date);
    day.days = 1;
    day.daysWithData = 1;
    month.days.set(d.visit_date, day);
  }
  const validDays = new Set(valid.map((d) => d.visit_date));
  for (const r of rows) {
    if (!validDays.has(r.visit_date)) continue; // never a row of a day that is not valid
    const month = months.get(r.visit_date.slice(0, 7))!;
    addRow(month.days.get(r.visit_date)!, r);
    addRow(month.scope, r);
    addRow(all, r);
  }

  // Months without a valid day are left out everywhere (their days are in no total).
  const used = [...months.values()].filter((m) => m.scope.days > 0);
  const lists: SuppressionList[] = [...scopeLists(all), ...childLists(all, used.map((m) => m.scope))];
  for (const m of used) {
    const dayScopes = [...m.days.values()];
    lists.push(...scopeLists(m.scope), ...childLists(m.scope, dayScopes));
    for (const d of dayScopes) lists.push(...scopeLists(d));
  }
  suppress(lists);

  return {
    months: used
      .map((m) => ({ month: m.scope.key, days: m.scope.days, daysWithData: m.scope.daysWithData }))
      .reverse(),
    firstDay: valid[0].visit_date,
    lastDay: valid[valid.length - 1].visit_date,
    all: publishScope(all),
    byMonth: new Map(
      used.map((m) => [m.scope.key, { month: publishScope(m.scope), days: [...m.days.values()].map(publishScope) }]),
    ),
  };
}

const rowOf = (s: PublishedScope, shift: ProvincialPeriodKey): ProvinceRow => ({
  key: s.key,
  days: s.days,
  daysWithData: s.daysWithData,
  cells: s.periods[shift],
});

/**
 * What one request shows: level 1 (month = null) every month and the
 * window, level 2 the days of one month and the month. A month without
 * valid days gives level 1 (the caller says so).
 */
export function provinceView(c: ProvinceComputed, shift: ProvincialPeriodKey, month: string | null): ProvinceView {
  const chosen = month ? c.byMonth.get(month) : undefined;
  const base = { shift, months: c.months, firstDay: c.firstDay, lastDay: c.lastDay };
  if (chosen) {
    return {
      ...base,
      month: chosen.month.key,
      total: rowOf(chosen.month, shift),
      rows: [...chosen.days].reverse().map((d) => rowOf(d, shift)),
    };
  }
  return {
    ...base,
    month: null,
    total: rowOf(c.all, shift),
    rows: c.months.map((m) => rowOf(c.byMonth.get(m.month)!.month, shift)),
  };
}

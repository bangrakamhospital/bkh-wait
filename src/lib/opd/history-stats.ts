import { isoWeekday } from "./history-range";
import {
  HISTORY_MIN_N,
  type HistoryChange,
  type HistoryClinic,
  type HistoryHour,
  type HistorySegment,
  type HistoryTrendPoint,
  type HistoryWeekday,
  type OpdHistory,
} from "./history-types";
import { mean, mergeSorted, roundOrNull, segment } from "./stats";

/**
 * Statistics and suppression of the OPD history page (pure). Definitions,
 * suppression rules and their limits: docs/opd-history.md.
 *
 * 1. buildPeriod() groups the rows of one period into cells, for all
 *    visible clinics together and for every clinic.
 * 2. It decides which cells to hide from their counts alone, for ALL of
 *    these lists at once. So what is hidden does not depend on the selected
 *    clinic (?clinic=).
 * 3. publishHistory() calculates statistics for the cells it returns only
 *    (suppressed cells never get any).
 */

/** One opd_daily row of a completely finalized day, visible clinics only. */
export interface HistoryDayRow {
  visit_date: string;
  clinic_code: string;
  clinic_name: string;
  sort_order: number;
  seen: number;
  seen_with_rx: number;
  screen_wait_minutes: number[];
  screen_excluded: number;
  rx_wait_minutes: number[];
  rx_excluded: number;
  has_segments: boolean;
}

/**
 * opd_hourly summed over the same clinic-days, per clinic and hour.
 * screen_* only over clinic-days with segment data.
 */
export interface HistoryHourRow {
  clinic_code: string;
  hour: number;
  seen: number;
  screen_wait_sum: number;
  screen_wait_n: number;
}

// ---------------------------------------------------------------------------
// Suppression
// ---------------------------------------------------------------------------

/** What suppression needs to know about a published cell. */
export interface SuppressionCell {
  /** Measured visits. */
  n: number;
  hidden: boolean;
}

/** A total and cells that split exactly its measured visits. */
export interface SuppressionList {
  total: SuppressionCell;
  cells: SuppressionCell[];
}

/**
 * Sets `hidden` on the cells. Cells may be in several lists (a clinic is a
 * cell of the clinic table and the total of its own trend, weekdays and
 * hours), so the rules run again until nothing changes:
 *   1. a cell with 1..HISTORY_MIN_N-1 measured visits is hidden;
 *   2. under a visible total, the hidden cells together are at least 2 cells
 *      and HISTORY_MIN_N visits (otherwise total - visible cells would give
 *      a small group away): else the smallest visible cell is hidden too,
 *      or the total when no cell is left;
 *   3. a hidden total hides all its cells (they would add up to it).
 * Cells with n = 0 are never hidden and never count as hidden cells.
 * Of equally small cells the first one is hidden, so the caller must pass
 * lists and cells in a fixed order: hiding another one after a cache
 * refresh would let two responses together show both.
 */
export function suppress(lists: readonly SuppressionList[]): void {
  for (const { total, cells } of lists) {
    for (const cell of [total, ...cells]) {
      if (cell.n > 0 && cell.n < HISTORY_MIN_N) cell.hidden = true;
    }
  }
  let changed = true;
  const hide = (cell: SuppressionCell) => {
    cell.hidden = true;
    changed = true;
  };
  while (changed) {
    changed = false;
    for (const { total, cells } of lists) {
      const hidden = cells.filter((c) => c.hidden);
      const visible = cells.filter((c) => c.n > 0 && !c.hidden).sort((a, b) => a.n - b.n);
      while (!total.hidden && hidden.length > 0 && !isSafeGroup(hidden)) {
        const next = visible.shift();
        hide(next ?? total);
        if (next) hidden.push(next);
      }
      if (total.hidden) visible.forEach(hide);
    }
  }
}

/** True when the hidden cells of a list do not give a small group away. */
function isSafeGroup(hidden: readonly SuppressionCell[]): boolean {
  return hidden.length >= 2 && hidden.reduce((n, c) => n + c.n, 0) >= HISTORY_MIN_N;
}

// ---------------------------------------------------------------------------
// Cells of one period
// ---------------------------------------------------------------------------

/** One wait segment of a cell. */
class SegmentCell implements SuppressionCell {
  n = 0;
  hidden = false;
  excluded = 0;
  base = 0;
  /** Sorted minutes arrays of the rows (references, not copies). */
  readonly minutes: (readonly number[])[] = [];

  add(minutes: readonly number[], excluded: number, base: number): void {
    this.n += minutes.length;
    this.excluded += excluded;
    this.base += base;
    if (minutes.length > 0) this.minutes.push(minutes);
  }
}

class DataCell {
  seen = 0;
  readonly days = new Set<string>();
  readonly screen = new SegmentCell();
  readonly rx = new SegmentCell();

  add(row: HistoryDayRow): void {
    this.seen += row.seen;
    this.days.add(row.visit_date);
    if (!row.has_segments) return; // nothing for the segments, not even base
    this.screen.add(row.screen_wait_minutes, row.screen_excluded, row.seen);
    this.rx.add(row.rx_wait_minutes, row.rx_excluded, row.seen_with_rx);
  }
}

interface HourCell extends SuppressionCell {
  seen: number;
  sum: number;
}

/** The lists of all visible clinics together, or of one clinic. */
class Scope {
  readonly total = new DataCell();
  readonly trend = new Map<string, DataCell>();
  readonly weekdays = new Map<number, DataCell>();
  readonly hours = new Map<number, HourCell>();
  /** Trend points of each weekday; only when every point is one day. */
  readonly weekdayPoints = new Map<number, Map<string, DataCell>>();

  private readonly granularity: OpdHistory["granularity"];

  constructor(granularity: OpdHistory["granularity"]) {
    this.granularity = granularity;
  }

  addDay(row: HistoryDayRow): void {
    const daily = this.granularity === "day";
    const weekday = isoWeekday(row.visit_date);
    const pointKey = daily ? row.visit_date : row.visit_date.slice(0, 7);
    const point = getOrCreate(this.trend, pointKey, () => new DataCell());
    const weekdayCell = getOrCreate(this.weekdays, weekday, () => new DataCell());
    for (const cell of [this.total, point, weekdayCell]) cell.add(row);
    if (daily) getOrCreate(this.weekdayPoints, weekday, () => new Map<string, DataCell>()).set(pointKey, point);
  }

  addHour(row: HistoryHourRow): void {
    const cell = getOrCreate(this.hours, row.hour, () => ({ n: 0, hidden: false, seen: 0, sum: 0 }));
    cell.seen += row.seen;
    cell.n += row.screen_wait_n;
    cell.sum += row.screen_wait_sum;
  }

  /** Lists that split this scope's total, in key order (not the order of the database rows). */
  lists(key: "screen" | "rx"): SuppressionList[] {
    const pick = <K extends string | number>(cells: Map<K, DataCell>) => byKey(cells).map(([, c]) => c[key]);
    const total = this.total[key];
    const lists: SuppressionList[] = [
      { total, cells: pick(this.trend) },
      { total, cells: pick(this.weekdays) },
      // A weekday is itself the total of its days in a daily trend.
      ...byKey(this.weekdayPoints).map(([weekday, points]) => ({
        total: this.weekdays.get(weekday)![key],
        cells: pick(points),
      })),
    ];
    if (key === "screen") lists.push({ total, cells: byKey(this.hours).map(([, c]) => c) });
    return lists;
  }
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}

function byKey<K extends string | number, V>(map: Map<K, V>): [K, V][] {
  return [...map].sort(([a], [b]) => (a < b ? -1 : 1));
}

interface ClinicScope {
  code: string;
  name: string;
  /** Date of the row that `name` comes from (the latest). */
  nameDate: string;
  sortOrder: number;
  scope: Scope;
}

export interface PeriodCells {
  all: Scope;
  /** Clinics with at least one visit seen, in display order. */
  clinics: ClinicScope[];
  daysWithoutSegments: number;
}

/** Groups one period into cells and decides which of them are hidden. */
export function buildPeriod(
  rows: readonly HistoryDayRow[],
  hours: readonly HistoryHourRow[],
  granularity: OpdHistory["granularity"],
): PeriodCells {
  const all = new Scope(granularity);
  const byCode = new Map<string, ClinicScope>();
  const daysWithoutSegments = new Set<string>();

  for (const row of rows) {
    const clinic = getOrCreate(byCode, row.clinic_code, () => ({
      code: row.clinic_code,
      name: row.clinic_name,
      nameDate: row.visit_date,
      sortOrder: row.sort_order,
      scope: new Scope(granularity),
    }));
    if (row.visit_date > clinic.nameDate) {
      clinic.name = row.clinic_name;
      clinic.nameDate = row.visit_date;
    }
    all.addDay(row);
    clinic.scope.addDay(row);
    if (row.seen > 0 && !row.has_segments) daysWithoutSegments.add(row.visit_date);
  }
  for (const row of hours) {
    if (row.seen === 0) continue;
    all.addHour(row);
    byCode.get(row.clinic_code)?.scope.addHour(row);
  }

  const clinics = [...byCode.values()]
    .filter((c) => c.scope.total.seen > 0)
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || b.scope.total.seen - a.scope.total.seen || (a.code < b.code ? -1 : 1),
    );

  for (const key of ["screen", "rx"] as const) {
    suppress([
      { total: all.total[key], cells: clinics.map((c) => c.scope.total[key]) },
      ...all.lists(key),
      ...clinics.flatMap((c) => c.scope.lists(key)),
    ]);
  }
  return { all, clinics, daysWithoutSegments: daysWithoutSegments.size };
}

// ---------------------------------------------------------------------------
// Published result
// ---------------------------------------------------------------------------

function publishSegment(cell: SegmentCell): HistorySegment {
  if (cell.hidden) {
    return {
      avgMinutes: null,
      medianMinutes: null,
      p90Minutes: null,
      n: null,
      excluded: null,
      base: cell.base,
      suppressed: true,
    };
  }
  return { ...segment(mergeSorted(cell.minutes), cell.excluded, cell.base), suppressed: false };
}

function publishCell(cell: DataCell) {
  return { seen: cell.seen, screenToDoctor: publishSegment(cell.screen), doctorToRx: publishSegment(cell.rx) };
}

function publishHour(hour: number, cell: HourCell): HistoryHour {
  const { seen, n, sum, hidden } = cell;
  if (hidden) return { hour, seen, avgMinutes: null, n: null, suppressed: true };
  return { hour, seen, avgMinutes: roundOrNull(n > 0 ? sum / n : null), n, suppressed: false };
}

/** Missing (a clinic without data in the previous period) = no comparison. */
function publishChange(current: HistorySegment, previous: SegmentCell | undefined): HistoryChange {
  const previousAvgMinutes = !previous || previous.hidden ? null : roundOrNull(mean(previous.minutes.flat()));
  // Change + current average = previous average, so all three are published or the change is not.
  const changeMinutes =
    current.avgMinutes === null || previousAvgMinutes === null ? null : current.avgMinutes - previousAvgMinutes;
  return { previousAvgMinutes, changeMinutes };
}

/** A total or clinic row with its change; `previous` null = no previous period. */
function publishRow(
  cell: DataCell,
  previous: { cell: DataCell | undefined } | null,
): Omit<HistoryClinic, "clinicCode" | "clinicName"> {
  const row = publishCell(cell);
  return {
    ...row,
    screenToDoctorChange: previous && publishChange(row.screenToDoctor, previous.cell?.screen),
    doctorToRxChange: previous && publishChange(row.doctorToRx, previous.cell?.rx),
  };
}

/** The statistics part of OpdHistory. An unknown clinic shows all clinics. */
export function publishHistory(
  current: PeriodCells,
  previous: PeriodCells | null,
  clinicCode: string | null,
): Pick<
  OpdHistory,
  | "daysWithData"
  | "daysWithoutSegments"
  | "totals"
  | "clinics"
  | "trendClinicCode"
  | "trend"
  | "weekdays"
  | "hours"
> {
  const previousClinics = new Map(previous?.clinics.map((c) => [c.code, c.scope.total]));
  const selected = current.clinics.find((c) => c.code === clinicCode);
  const scope = selected?.scope ?? current.all;

  return {
    daysWithData: current.all.total.days.size,
    daysWithoutSegments: current.daysWithoutSegments,
    totals: publishRow(current.all.total, previous && { cell: previous.all.total }),
    clinics: current.clinics.map((c) => ({
      clinicCode: c.code,
      clinicName: c.name,
      ...publishRow(c.scope.total, previous && { cell: previousClinics.get(c.code) }),
    })),
    trendClinicCode: selected?.code ?? null,
    trend: byKey(scope.trend).map(([key, cell]): HistoryTrendPoint => ({ key, ...publishCell(cell) })),
    weekdays: byKey(scope.weekdays).map(
      ([weekday, cell]): HistoryWeekday => ({ weekday, days: cell.days.size, ...publishCell(cell) }),
    ),
    hours: byKey(scope.hours).map(([hour, cell]) => publishHour(hour, cell)),
  };
}

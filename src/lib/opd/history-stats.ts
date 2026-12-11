import { isoWeekday } from "./history-range";
import {
  HISTORY_MIN_N,
  LAB_TAT_ROWS,
  LAB_TAT_SEGMENTS,
  PROVINCIAL_PERIODS,
  SERVICE_STEPS,
  STEPS_GROUPS,
  type HistoryChange,
  type HistoryLabTat,
  type LabTatCell,
  type LabTatRowKey,
  type LabTatSegment,
  type LabTatTable,
  type ProvincialPeriodKey,
  type ProvincialRowKey,
  type StepsGroupKey,
  type HistoryNoLab,
  type HistoryClinic,
  type HistoryHour,
  type HistorySegment,
  type HistorySteps,
  type HistoryTrendPoint,
  type HistoryWeekday,
  type OpdHistory,
  type ServiceStepKey,
} from "./history-types";
import { mean, mergeSorted, roundOrNull, segment } from "./stats";

/**
 * Statistics and suppression of the OPD history page (pure). Definitions,
 * suppression rules and their limits: docs/opd-history.md.
 *
 * 1. buildPeriod() groups the rows of one period into cells, for all
 *    visible clinics together and for every clinic.
 * 2. It decides which cells to hide from their counts alone, for every
 *    scope at once but each list (a table or chart) on its own
 *    (suppressEach). So what is hidden does not depend on the selected
 *    clinic (?clinic=), and a cell hidden in one view never hides another.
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
  /** Service steps: visits that qualify and seconds per step over them. */
  steps_n: number;
  step_wait_screen_sec: number;
  step_screen_sec: number;
  step_wait_doctor_sec: number;
  step_doctor_sec: number;
  step_wait_rx_sec: number;
  has_steps: boolean;
  /** Of the steps_n visits, those without a lab order and the sum of their totals (db/017). */
  steps_nolab_n: number | null;
  steps_nolab_total_sec: number | null;
  /** The no-lab figures are valid: computed with these steps (steps_nolab_at = steps_at). */
  has_nolab: boolean;
}

export const STEP_COLUMNS = {
  waitScreen: "step_wait_screen_sec",
  screen: "step_screen_sec",
  waitDoctor: "step_wait_doctor_sec",
  doctor: "step_doctor_sec",
  waitRx: "step_wait_rx_sec",
} as const satisfies Record<ServiceStepKey, keyof HistoryDayRow>;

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

/** A cell with 1..HISTORY_MIN_N-1 measured visits (n = 0 is empty, never small). */
export const isSmall = (c: SuppressionCell): boolean => c.n > 0 && c.n < HISTORY_MIN_N;

/**
 * suppress() for every list ON ITS OWN, so a cell hidden in one list never
 * hides or reveals anything in another: each list is decided over copies of
 * its cells whose total counts as shown unless it is small itself, and a
 * cell is published hidden when it is hidden in a list where it is a cell.
 * A total is hidden only when suppress() hides it in one of its own lists,
 * which happens only when it is small (its cells add up to it) or when its
 * cells add up to less (hours, if opd_hourly ever disagreed). A cell hidden
 * in one list is never hidden in another for that. Accepted leftover risk: a cell
 * hidden in one list can be found by subtraction across lists (another view
 * of the page), see docs/opd-history.md "สิ่งที่การปิดค่าไม่ได้ป้องกัน".
 */
export function suppressEach(lists: readonly SuppressionList[]): void {
  for (const { total, cells } of lists) {
    const copy = (c: SuppressionCell) => ({ n: c.n, hidden: false });
    const own = { total: copy(total), cells: cells.map(copy) };
    suppress([own]);
    if (own.total.hidden) total.hidden = true;
    own.cells.forEach((c, i) => {
      if (c.hidden) cells[i].hidden = true;
    });
  }
}

/**
 * The secondary rule of one list of the steps filters and the เวลาแลป card
 * (docs/opd-history.md "การปิดค่ากลุ่มเล็ก"): when the total is not small and
 * exactly one non-empty cell is hidden, the smallest other non-empty shown
 * cell is hidden too (else total - the shown cells would give it away); of
 * equal ones the first in the given order. The total is never hidden here.
 * Returns true when it hid a cell.
 */
export function hidePartner(total: SuppressionCell, cells: readonly SuppressionCell[]): boolean {
  if (isSmall(total) || cells.filter((c) => c.n > 0 && c.hidden).length !== 1) return false;
  let partner: SuppressionCell | undefined;
  for (const c of cells) {
    if (c.n > 0 && !c.hidden && (!partner || c.n < partner.n)) partner = c;
  }
  if (!partner) return false;
  partner.hidden = true;
  return true;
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

/** Service steps of a scope's total. */
class StepsCell implements SuppressionCell {
  n = 0;
  hidden = false;
  base = 0;
  /** Seconds per step, in the order of SERVICE_STEPS. */
  readonly seconds = SERVICE_STEPS.map(() => 0);

  add(row: HistoryDayRow): void {
    // Without seen visits there is no base (a recount can still find some),
    // and a clinic that has none in the whole period is not listed: its
    // visits would be in the total but in no cell of the suppression list.
    if (!row.has_steps || row.seen === 0) return;
    this.n += row.steps_n;
    this.base += row.seen;
    SERVICE_STEPS.forEach(({ key }, i) => {
      this.seconds[i] += row[STEP_COLUMNS[key]];
    });
  }
}

/**
 * The no-lab total of a scope's total. `lab` = the other visits of the
 * same steps (base - n): never published, but n and base would give it
 * away, so it is suppressed together with this cell (buildPeriod).
 */
class NoLabCell implements SuppressionCell {
  n = 0;
  hidden = false;
  /** steps_n of the same rows. */
  base = 0;
  seconds = 0;
  readonly lab: SuppressionCell = { n: 0, hidden: false };

  add(row: HistoryDayRow): void {
    // the rows of StepsCell, and only where the no-lab figures are valid
    if (!row.has_steps || row.seen === 0 || !row.has_nolab) return;
    const n = row.steps_nolab_n ?? 0;
    this.n += n;
    this.seconds += row.steps_nolab_total_sec ?? 0;
    this.base += Math.max(row.steps_n, n);
    this.lab.n = this.base - this.n;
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
  readonly steps = new StepsCell();
  readonly noLab = new NoLabCell();
  readonly trend = new Map<string, DataCell>();
  readonly weekdays = new Map<number, DataCell>();
  readonly hours = new Map<number, HourCell>();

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
    this.steps.add(row);
    this.noLab.add(row);
  }

  addHour(row: HistoryHourRow): void {
    const cell = getOrCreate(this.hours, row.hour, () => ({ n: 0, hidden: false, seen: 0, sum: 0 }));
    cell.seen += row.seen;
    cell.n += row.screen_wait_n;
    cell.sum += row.screen_wait_sum;
  }

  /**
   * Lists that split this scope's total, one per chart (trend, weekdays,
   * hours), in key order (not the order of the database rows). No list links
   * a weekday to its days of a daily trend (two charts): see suppressEach().
   */
  lists(key: "screen" | "rx"): SuppressionList[] {
    const pick = <K extends string | number>(cells: Map<K, DataCell>) => byKey(cells).map(([, c]) => c[key]);
    const total = this.total[key];
    const lists: SuppressionList[] = [
      { total, cells: pick(this.trend) },
      { total, cells: pick(this.weekdays) },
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
  daysWithoutSteps: number;
  daysWithoutNoLab: number;
}

/**
 * Hides no-lab cells (after the steps were decided, which they never
 * change). Lists: the total of all clinics = sum of the clinics, for the
 * no-lab visits and for the other (lab) visits of the same steps; cells with
 * n = 0 are left out of them (a hidden one would count as a hidden cell).
 * Per scope, the no-lab cell and its lab cell are hidden together (one
 * gives the other away through the published base), and both are hidden
 * when the scope's steps are, so a small lab group is never shown by
 * subtraction either. Repeats until nothing changes.
 */
function suppressNoLab(scopes: readonly { steps: SuppressionCell; noLab: NoLabCell }[], all: { noLab: NoLabCell }): void {
  const cells = scopes.map((s) => s.noLab);
  const used = (c: SuppressionCell) => c.n > 0;
  const lists: SuppressionList[] = [
    { total: all.noLab, cells: cells.filter((c) => c !== all.noLab && used(c)) },
    { total: all.noLab.lab, cells: cells.filter((c) => c !== all.noLab).map((c) => c.lab).filter(used) },
  ];
  for (const s of scopes) {
    if (s.steps.hidden) s.noLab.hidden = s.noLab.lab.hidden = true;
  }
  let changed = true;
  while (changed) {
    suppress(lists);
    changed = false;
    for (const c of cells) {
      if (c.hidden !== c.lab.hidden) {
        c.hidden = c.lab.hidden = true;
        changed = true;
      }
    }
  }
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
  const daysWithoutSteps = new Set<string>();
  const daysWithoutNoLab = new Set<string>();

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
    if (row.seen > 0 && !row.has_steps) daysWithoutSteps.add(row.visit_date);
    if (row.seen > 0 && !(row.has_steps && row.has_nolab)) daysWithoutNoLab.add(row.visit_date);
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

  // Each list on its own (suppressEach): a clinic hidden in the clinic table
  // no longer hides its own trend, weekdays and hours, and a hidden weekday
  // no longer hides its days of the trend.
  for (const key of ["screen", "rx"] as const) {
    suppressEach([
      { total: all.total[key], cells: clinics.map((c) => c.scope.total[key]) },
      ...all.lists(key),
      ...clinics.flatMap((c) => c.scope.lists(key)),
    ]);
  }
  // The steps are published for the total and the clinics only: one list,
  // decided exactly as before the filters (the default ทั้งวัน + ทั้งหมด view).
  suppress([{ total: all.steps, cells: clinics.map((c) => c.scope.steps) }]);
  suppressNoLab([all, ...clinics.map((c) => c.scope)], all);
  return {
    all,
    clinics,
    daysWithoutSegments: daysWithoutSegments.size,
    daysWithoutSteps: daysWithoutSteps.size,
    daysWithoutNoLab: daysWithoutNoLab.size,
  };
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

/**
 * Average whole minutes of the steps and their total, for n > 0 visits. The
 * total is rounded first. Every step gets its whole minutes, and the minutes
 * still missing go to the steps with the largest remainders (equal ones in
 * step order), so the steps always add up to the total. All of them are
 * >= 0, and a step of 0 seconds stays 0. Exact (whole seconds).
 */
export function roundSteps(seconds: readonly number[], n: number): { minutes: number[]; totalMinutes: number } {
  const divisor = n * 60;
  const totalMinutes = Math.round(seconds.reduce((a, b) => a + b, 0) / divisor);
  const minutes = seconds.map((s) => (s - (s % divisor)) / divisor);
  const missing = totalMinutes - minutes.reduce((a, b) => a + b, 0);
  const byRemainder = seconds.map((s, i) => ({ i, rest: s % divisor })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of byRemainder.slice(0, missing)) minutes[i]++;
  return { minutes, totalMinutes };
}

/**
 * n can be higher than base (frozen `seen`) after a recount; those n visits
 * were seen too, so base is then n. A hidden cell keeps its own base, which
 * would otherwise give n away.
 */
export function publishSteps({
  n,
  base,
  seconds,
  hidden,
}: Pick<StepsCell, "n" | "base" | "seconds" | "hidden">): HistorySteps {
  if (hidden) return { steps: null, totalMinutes: null, n: null, base, suppressed: true };
  if (n === 0) return { steps: null, totalMinutes: null, n: 0, base, suppressed: false };
  const { minutes, totalMinutes } = roundSteps(seconds, n);
  const steps = Object.fromEntries(SERVICE_STEPS.map(({ key }, i) => [key, minutes[i]])) as Record<
    ServiceStepKey,
    number
  >;
  return { steps, totalMinutes, n, base: Math.max(base, n), suppressed: false };
}

/** Whole minutes of the average total, rounded like the steps' total (roundSteps). */
export function publishNoLab({
  n,
  base,
  seconds,
  hidden,
}: Pick<NoLabCell, "n" | "base" | "seconds" | "hidden">): HistoryNoLab {
  if (hidden) return { totalMinutes: null, n: null, base: null, suppressed: true };
  if (n === 0) return { totalMinutes: null, n: 0, base, suppressed: false };
  return { totalMinutes: Math.round(seconds / (n * 60)), n, base, suppressed: false };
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
  { total, steps, noLab }: Scope,
  previous: { cell: DataCell | undefined } | null,
): Omit<HistoryClinic, "clinicCode" | "clinicName"> {
  const row = publishCell(total);
  return {
    ...row,
    serviceSteps: publishSteps(steps),
    serviceStepsNoLab: publishNoLab(noLab),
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
  | "daysWithoutSteps"
  | "daysWithoutNoLab"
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
    daysWithoutSteps: current.daysWithoutSteps,
    daysWithoutNoLab: current.daysWithoutNoLab,
    totals: publishRow(current.all, previous && { cell: previous.all.total }),
    clinics: current.clinics.map((c) => ({
      clinicCode: c.code,
      clinicName: c.name,
      ...publishRow(c.scope, previous && { cell: previousClinics.get(c.code) }),
    })),
    trendClinicCode: selected?.code ?? null,
    trend: byKey(scope.trend).map(([key, cell]): HistoryTrendPoint => ({ key, ...publishCell(cell) })),
    weekdays: byKey(scope.weekdays).map(
      ([weekday, cell]): HistoryWeekday => ({ weekday, days: cell.days.size, ...publishCell(cell) }),
    ),
    hours: byKey(scope.hours).map(([hour, cell]) => publishHour(hour, cell)),
  };
}

// ---------------------------------------------------------------------------
// Steps filter (ทั้งวัน / เช้า / บ่าย x ทั้งหมด / นัด / นัด + LX / มาเอง / มาเอง + LX, db/021)
// ---------------------------------------------------------------------------

/**
 * opd_daily_clinic_group summed over the days of a period with valid
 * per-clinic groups (history.ts), per shown clinic, period, appointment, lab
 * and LX (lab OR xray OR special). Clinic-days whose opd_daily row has
 * seen = 0 are left out, as in StepsCell.
 */
export interface ClinicGroupRow {
  clinic_code: string;
  period: "AM" | "PM";
  appt: boolean;
  lab: boolean;
  /** The provincial "LX": a lab order with items, a non-cancelled X-ray or a special examination. */
  lx: boolean;
  seen: number;
  steps_n: number;
  step_wait_screen_sec: number;
  step_screen_sec: number;
  step_wait_doctor_sec: number;
  step_doctor_sec: number;
  step_wait_rx_sec: number;
}

/** The group of the steps filter (a row of PROVINCIAL_ROWS) that a group row belongs to. */
export function stepsGroupOf(r: Pick<ClinicGroupRow, "appt" | "lx">): ProvincialRowKey {
  if (r.appt) return r.lx ? "apptLx" : "appt";
  return r.lx ? "walkInLx" : "walkIn";
}

/** "am|appt": the key of one filter. */
export const stepsFilterKey = (shift: ProvincialPeriodKey, group: StepsGroupKey): string => `${shift}|${group}`;

/** Steps and no-lab total of one filter cell, in the shapes publishSteps / publishNoLab read. */
class FilterCell {
  readonly steps = { n: 0, base: 0, seconds: SERVICE_STEPS.map(() => 0), hidden: false };
  /** base = steps n; lab = the other visits of the same steps (base - n), never published (as NoLabCell). */
  readonly noLab = { n: 0, base: 0, seconds: 0, hidden: false, lab: { n: 0, hidden: false } as SuppressionCell };

  add(r: ClinicGroupRow): void {
    const seconds = SERVICE_STEPS.map(({ key }) => r[STEP_COLUMNS[key]]);
    this.steps.n += r.steps_n;
    this.steps.base += r.seen;
    seconds.forEach((s, i) => {
      this.steps.seconds[i] += s;
    });
    this.noLab.base += r.steps_n;
    if (!r.lab) {
      this.noLab.n += r.steps_n;
      this.noLab.seconds += seconds.reduce((a, b) => a + b, 0);
    }
    this.noLab.lab.n = this.noLab.base - this.noLab.n;
  }
}

type FilterTable = Map<string, FilterCell>;

const FILTER_KEYS = PROVINCIAL_PERIODS.flatMap((p) => STEPS_GROUPS.map((g) => stepsFilterKey(p.key, g.key)));
const DEFAULT_FILTER_KEY = stepsFilterKey("all", "all");

const makeFilterTable = (): FilterTable => new Map(FILTER_KEYS.map((k) => [k, new FilterCell()]));

/**
 * Small-cell suppression of ONE filter view (one shift x group): `all` = the
 * total of the shown clinics, `clinics` = their cells in display order. Lists,
 * of this view only: all = the clinics, for the steps (n), the no-lab visits
 * and the lab visits (base - n of the no-lab cell, never published):
 *   1. a cell with 1..HISTORY_MIN_N-1 visits is hidden (n = 0 is empty);
 *   2. links within a cell, as suppressNoLab: hidden steps hide the no-lab
 *      cell, the no-lab and lab cells are hidden together, and when
 *      `noLabIsSteps` (นัด / มาเอง without LX: every visit is without lab)
 *      a hidden no-lab cell hides the steps;
 *   3. hidePartner() on each of the three lists (steps, no-lab, lab);
 *   repeating 2 and 3 until nothing changes.
 * Nothing links two views (ทั้งวัน = เช้า + บ่าย, ทั้งหมด = the 4 groups) or
 * a view with the default table, so a small บ่าย + นัด cell never hides a
 * large เช้า + นัด one. Accepted leftover risk: a hidden cell can be
 * estimated by subtraction across views (ทั้งวัน - เช้า, ทั้งหมด - the other
 * groups, the default table - the groups); the figures are mean waits of
 * aggregates without identities (docs/opd-history.md). The result depends
 * only on the sums and the clinic order, so the same data always hide the
 * same cells.
 */
function suppressFilterView(all: FilterCell, clinics: readonly FilterCell[], noLabIsSteps: boolean): void {
  const cells = [all, ...clinics];
  for (const c of cells) {
    for (const x of [c.steps, c.noLab, c.noLab.lab]) x.hidden = isSmall(x);
  }
  const kinds = [(c: FilterCell) => c.steps, (c: FilterCell) => c.noLab, (c: FilterCell) => c.noLab.lab];
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of cells) {
      const noLab = c.steps.hidden || c.noLab.hidden || c.noLab.lab.hidden;
      c.noLab.hidden = c.noLab.lab.hidden = noLab;
      if (noLabIsSteps && noLab) c.steps.hidden = true;
    }
    for (const of of kinds) {
      if (hidePartner(of(all), clinics.map(of))) changed = true;
    }
  }
}

/** The service steps of one row (a clinic, or all of them) under one filter. */
export type FilteredSteps = Pick<HistoryClinic, "serviceSteps" | "serviceStepsNoLab">;

/** Every filter but the default (ทั้งวัน + ทั้งหมด, published by publishHistory), by stepsFilterKey. */
export interface StepsFilters {
  daysWithGroups: number;
  slices: Map<string, { totals: FilteredSteps; clinics: Map<string, FilteredSteps> }>;
}

/**
 * Groups the per-clinic group rows into the filters (3 periods x 5 groups)
 * for all clinics together and for every clinic of `period` (others are
 * dropped, also from the total), and decides which cells of each filter but
 * the default are hidden, every filter on its own (suppressFilterView). The
 * default ทั้งวัน + ทั้งหมด is the opd_daily figure of buildPeriod, decided
 * there exactly as before the filters; `period` is never changed here.
 */
export function buildStepsFilters(
  period: PeriodCells,
  rows: readonly ClinicGroupRow[],
  daysWithGroups: number,
): StepsFilters {
  const all = makeFilterTable();
  const byCode = new Map(period.clinics.map((c) => [c.code, makeFilterTable()]));
  for (const r of rows) {
    const clinic = byCode.get(r.clinic_code);
    if (!clinic) continue;
    for (const shift of ["all", r.period === "AM" ? "am" : "pm"] as const) {
      for (const group of ["all", stepsGroupOf(r)] as const) {
        const k = stepsFilterKey(shift, group);
        all.get(k)!.add(r);
        clinic.get(k)!.add(r);
      }
    }
  }

  const clinicTables = [...byCode.values()];
  for (const p of PROVINCIAL_PERIODS) {
    for (const g of STEPS_GROUPS) {
      const k = stepsFilterKey(p.key, g.key);
      if (k === DEFAULT_FILTER_KEY) continue;
      suppressFilterView(
        all.get(k)!,
        clinicTables.map((t) => t.get(k)!),
        g.key === "appt" || g.key === "walkIn",
      );
    }
  }

  const publish = (c: FilterCell): FilteredSteps => ({
    serviceSteps: publishSteps(c.steps),
    serviceStepsNoLab: publishNoLab(c.noLab),
  });
  const slices: StepsFilters["slices"] = new Map();
  for (const k of FILTER_KEYS) {
    if (k === DEFAULT_FILTER_KEY) continue;
    slices.set(k, {
      totals: publish(all.get(k)!),
      clinics: new Map([...byCode].map(([code, t]) => [code, publish(t.get(k)!)])),
    });
  }
  return { daysWithGroups, slices };
}

/** Average minutes with one decimal from a sum of seconds over n > 0 visits. */
const avg1 = (seconds: number, n: number): number => Math.round((seconds / n / 60) * 10) / 10;

// ---------------------------------------------------------------------------
// Lab and X-ray turnaround ("เวลาแลป", db/020)
// ---------------------------------------------------------------------------

/** Segment kinds of opd_daily_lab: the lab ones, then X-ray (request -> accepted). */
const TAT_KEYS = [...LAB_TAT_SEGMENTS.map((s) => s.key), "xray"] as const;
type TatKey = (typeof TAT_KEYS)[number];

/** opd_daily_lab summed over the days of a period with a valid lab turnaround (history.ts), per period and appt. */
export type LabTatRow = {
  period: "AM" | "PM";
  appt: boolean;
  lab_visits: number;
  xray_visits: number;
} & { [K in `${TatKey}_${"n" | "sec" | "over60" | "over120" | "dropped"}`]: number };

class TatSums implements SuppressionCell {
  n = 0;
  hidden = false;
  sec = 0;
  over60 = 0;
  over120 = 0;
  dropped = 0;

  add(r: LabTatRow, k: TatKey): void {
    this.n += r[`${k}_n`];
    this.sec += r[`${k}_sec`];
    this.over60 += r[`${k}_over60`];
    this.over120 += r[`${k}_over120`];
    this.dropped += r[`${k}_dropped`];
  }
}

class LabTatSums {
  labVisits = 0;
  xrayVisits = 0;
  readonly tat = Object.fromEntries(TAT_KEYS.map((k) => [k, new TatSums()])) as Record<TatKey, TatSums>;

  add(r: LabTatRow): void {
    this.labVisits += r.lab_visits;
    this.xrayVisits += r.xray_visits;
    for (const k of TAT_KEYS) this.tat[k].add(r, k);
  }
}

const pct = (part: number, n: number): number => Math.round((part / n) * 100);

function publishTat(t: TatSums): LabTatSegment {
  if (t.hidden) return { avgMinutes: null, n: null, dropped: null, over60Pct: null, over120Pct: null, suppressed: true };
  if (t.n === 0) return { avgMinutes: null, n: 0, dropped: t.dropped, over60Pct: null, over120Pct: null, suppressed: false };
  return {
    avgMinutes: avg1(t.sec, t.n),
    n: t.n,
    dropped: t.dropped,
    over60Pct: pct(t.over60, t.n),
    over120Pct: pct(t.over120, t.n),
    suppressed: false,
  };
}

function publishLabTatCell(c: LabTatSums): LabTatCell {
  return {
    labVisits: c.labVisits,
    collect: publishTat(c.tat.collect),
    process: publishTat(c.tat.process),
    total: publishTat(c.tat.total),
    xrayVisits: c.xrayVisits,
    xray: publishTat(c.tat.xray),
  };
}

/**
 * The three tables (ทั้งวัน = AM + PM; rows นัด / มาเอง, total = both).
 * The page shows one table (the shift of the filter). Every segment kind of
 * every table is suppressed on its own n, over that table's only list
 * (total = the 2 rows): a cell with 1..HISTORY_MIN_N-1 visits is hidden,
 * then hidePartner() (one row hidden under a total that is not small: the
 * other row too). Nothing links ทั้งวัน to เช้า + บ่าย, so a small บ่าย cell
 * never hides a เช้า or ทั้งวัน cell. Accepted leftover risk: a hidden cell
 * can be estimated by subtraction across tables (ทั้งวัน - เช้า = บ่าย),
 * as on the แบบจังหวัด tab. Visit counts are always shown.
 */
export function buildLabTat(rows: readonly LabTatRow[], daysWithLab: number): HistoryLabTat {
  const keys = LAB_TAT_ROWS.map((r) => r.key);
  const make = () => ({ rows: new Map(keys.map((k) => [k, new LabTatSums()])), total: new LabTatSums() });
  const cells = Object.fromEntries(PROVINCIAL_PERIODS.map((p) => [p.key, make()])) as Record<
    ProvincialPeriodKey,
    ReturnType<typeof make>
  >;
  for (const r of rows) {
    const row: LabTatRowKey = r.appt ? "appt" : "walkIn";
    for (const p of ["all", r.period === "AM" ? "am" : "pm"] as const) {
      cells[p].rows.get(row)!.add(r);
      cells[p].total.add(r);
    }
  }
  for (const k of TAT_KEYS) {
    for (const p of PROVINCIAL_PERIODS) {
      const total = cells[p.key].total.tat[k];
      const parts = keys.map((x) => cells[p.key].rows.get(x)!.tat[k]);
      for (const c of [total, ...parts]) c.hidden = isSmall(c);
      hidePartner(total, parts);
    }
  }
  const publish = (t: ReturnType<typeof make>): LabTatTable => ({
    rows: Object.fromEntries(keys.map((k) => [k, publishLabTatCell(t.rows.get(k)!)])) as Record<LabTatRowKey, LabTatCell>,
    total: publishLabTatCell(t.total),
  });
  return {
    daysWithLab,
    periods: { all: publish(cells.all), am: publish(cells.am), pm: publish(cells.pm) },
  };
}

import type { HistoryMode, HistoryPeriod } from "./history-types";

/**
 * Periods of the OPD history page (pure; docs/opd-history.md): URL
 * parameters -> requested period -> the part with available data + the
 * period it is compared with. Dates are "YYYY-MM-DD" calendar days of
 * Asia/Bangkok, so plain UTC arithmetic on them is exact.
 */

export const HISTORY_MAX_RANGE_DAYS = 366;

export type HistoryParams = Record<string, string | string[] | undefined>;

export interface DateRange {
  from: string;
  to: string;
}

/** First and last day with finalized data. */
export interface HistoryLimits {
  minDate: string;
  maxDate: string;
}

/** The whole period asked for, before it is cut to the available days. */
export interface HistoryRequest extends DateRange {
  mode: HistoryMode;
}

export type PreviousPeriod = DateRange & { label: string };

export type ParsedParams =
  /** request null = no mode given: use defaultRequest(). */
  | { ok: true; request: HistoryRequest | null }
  | { ok: false; message: string };

export type ResolvedPeriod =
  | { ok: true; period: HistoryPeriod; previous: PreviousPeriod | null }
  | { ok: false; message: string };

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** True for a real calendar date written YYYY-MM-DD (so not 2026-02-30). */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = toMs(value);
  return !Number.isNaN(ms) && toDate(ms) === value;
}

export const addDays = (date: string, days: number): string => toDate(toMs(date) + days * DAY_MS);

/** Number of calendar days from..to, both included. */
export const countDays = (from: string, to: string): number => (toMs(to) - toMs(from)) / DAY_MS + 1;

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export const isoWeekday = (date: string): number => new Date(toMs(date)).getUTCDay() || 7;

/** The whole month that contains the date. */
function monthOf(date: string): DateRange {
  const [year, month] = date.split("-").map(Number);
  // Day 0 of the next month = the last day of this one.
  return { from: `${date.slice(0, 7)}-01`, to: toDate(Date.UTC(year, month, 0)) };
}

/** Same month and day one year earlier; 29 Feb becomes 28 Feb. */
function yearBefore(date: string): string {
  const same = `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;
  return isRealDate(same) ? same : `${same.slice(0, 4)}-02-28`;
}

// ---------------------------------------------------------------------------
// Thai labels (Buddhist era)
// ---------------------------------------------------------------------------

const MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
];

function thaiParts(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return { year: year + 543, month: MONTHS[month - 1], day };
}

function dayLabel(date: string): string {
  const { day, month, year } = thaiParts(date);
  return `${day} ${month} ${year}`;
}

/** "1–10 ธันวาคม 2569", "25 พฤศจิกายน – 3 ธันวาคม 2569", ... */
function rangeLabel(from: string, to: string): string {
  if (from === to) return dayLabel(from);
  const a = thaiParts(from);
  const b = thaiParts(to);
  if (a.year !== b.year) return `${dayLabel(from)} – ${dayLabel(to)}`;
  if (a.month !== b.month) return `${a.day} ${a.month} – ${dayLabel(to)}`;
  return `${a.day}–${dayLabel(to)}`;
}

/** Label of a period; a month or year that is not whole is labelled by its dates. */
function periodLabel(mode: HistoryMode, { from, to }: DateRange): string {
  const end = thaiParts(to);
  if (mode === "month" && to === monthOf(from).to) return `${end.month} ${end.year}`;
  if (mode === "fy" && to.endsWith("-09-30")) return `ปีงบประมาณ ${end.year}`;
  if (mode === "year" && to.endsWith("-12-31")) return `ปี พ.ศ. ${end.year}`;
  return rangeLabel(from, to);
}

// ---------------------------------------------------------------------------
// URL parameters
// ---------------------------------------------------------------------------

/** One non-empty value; undefined when missing, empty or repeated (?x=1&x=2). */
export function singleParam(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

const invalid = (message: string) => ({ ok: false as const, message });
const valid = (mode: HistoryMode, from: string, to: string) => ({ ok: true as const, request: { mode, from, to } });

/** Parameters of other modes are ignored. */
export function parseHistoryParams(params: HistoryParams): ParsedParams {
  // Missing or empty = default; repeated = invalid.
  if (!params.mode) return { ok: true, request: null };
  const mode = singleParam(params.mode);

  switch (mode) {
    case "day": {
      const date = singleParam(params.date);
      if (!date || !isRealDate(date)) return invalid("วันที่ไม่ถูกต้อง");
      return valid(mode, date, date);
    }
    case "range": {
      const from = singleParam(params.from);
      const to = singleParam(params.to);
      if (!from || !to || !isRealDate(from) || !isRealDate(to)) {
        return invalid("วันที่เริ่มต้นหรือวันที่สิ้นสุดไม่ถูกต้อง");
      }
      if (from > to) return invalid("วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด");
      if (countDays(from, to) > HISTORY_MAX_RANGE_DAYS) {
        return invalid(`เลือกช่วงวันที่ได้ไม่เกิน ${HISTORY_MAX_RANGE_DAYS} วัน`);
      }
      return valid(mode, from, to);
    }
    case "month": {
      const month = singleParam(params.month);
      if (!month || !isRealDate(`${month}-01`)) return invalid("เดือนไม่ถูกต้อง");
      const { from, to } = monthOf(`${month}-01`);
      return valid(mode, from, to);
    }
    case "fy":
    case "year": {
      const y = singleParam(params.y);
      if (!y || !/^2[5-9]\d{2}$/.test(y)) return invalid("ปีไม่ถูกต้อง ต้องเป็นปี พ.ศ. 4 หลัก เช่น 2569");
      const year = Number(y) - 543;
      return mode === "fy"
        ? valid(mode, `${year - 1}-10-01`, `${year}-09-30`)
        : valid(mode, `${year}-01-01`, `${year}-12-31`);
    }
    default:
      return invalid("รูปแบบช่วงเวลาไม่ถูกต้อง");
  }
}

/** Without parameters: the month of the latest finalized day. */
export function defaultRequest(limits: HistoryLimits): HistoryRequest {
  return { mode: "month", ...monthOf(limits.maxDate) };
}

// ---------------------------------------------------------------------------
// Available part and comparison period
// ---------------------------------------------------------------------------

export function resolvePeriod(request: HistoryRequest, limits: HistoryLimits): ResolvedPeriod {
  const { mode } = request;
  const from = request.from < limits.minDate ? limits.minDate : request.from;
  const to = request.to > limits.maxDate ? limits.maxDate : request.to;
  if (from > to) {
    const available = `${dayLabel(limits.minDate)} ถึง ${dayLabel(limits.maxDate)}`;
    return invalid(`ไม่มีข้อมูลในช่วงที่เลือก (มีข้อมูลตั้งแต่ ${available})`);
  }

  const before = previousRange(request, to);
  // Start cut off by minDate: there is no even comparison. The comparison
  // period always ends before `from`, so only its start can be unavailable.
  const comparable = from === request.from && before.from >= limits.minDate;
  return {
    ok: true,
    period: {
      mode,
      from,
      to,
      label: periodLabel(mode, request),
      clamped: from !== request.from || to !== request.to,
    },
    previous: comparable ? { ...before, label: periodLabel(mode, before) } : null,
  };
}

/**
 * The period just before `request`; when the data ends at `to`, before the
 * end of the request, only the same elapsed part of it:
 *   day / range  moved back by the number of days REQUESTED
 *   month        the previous month, up to the same day of the month or its
 *                last day (1-30 Mar -> all of Feb)
 *   fy / year    the previous year, up to the same date (29 Feb -> 28 Feb)
 * A complete month or year is compared with the whole previous one, even
 * when their lengths differ (30 / 31 days, leap years).
 */
function previousRange(request: HistoryRequest, to: string): DateRange {
  switch (request.mode) {
    case "day":
    case "range": {
      const days = countDays(request.from, request.to);
      return { from: addDays(request.from, -days), to: addDays(to, -days) };
    }
    case "month": {
      const month = monthOf(addDays(request.from, -1));
      const sameDay = addDays(month.from, countDays(request.from, to) - 1);
      const cut = to < request.to && sameDay < month.to;
      return cut ? { from: month.from, to: sameDay } : month;
    }
    case "fy":
    case "year":
      return { from: yearBefore(request.from), to: yearBefore(to) };
  }
}

// Shared contract of the "แบบจังหวัด" tab (/opd/province), between the data
// layer (src/lib/opd/province.ts, province-stats.ts) and the UI
// (src/components/opd/province/*, src/app/opd/province/*). Client-safe.
// Definitions and suppression: docs/opd-history.md "แท็บแบบจังหวัด".

import { PROVINCIAL_PERIODS, PROVINCIAL_ROWS, type ProvincialPeriodKey } from "./history-types";

export { PROVINCIAL_PERIODS, type ProvincialPeriodKey };

/** Target of the total wait (รอคัดกรอง + รอพบแพทย์ + รอรับยา), minutes; judged on the shown 1-decimal value. */
export const PROVINCE_TARGET_MINUTES = 120;

/** At most this many calendar months, ending with the month of the latest finalized day. */
export const PROVINCE_MAX_MONTHS = 15;

/** The provincial dashboard this tab mirrors (our own figures, not theirs). */
export const PROVINCE_SITE_URL = "https://datacenter.plkhealth.go.th/opd-wait/";

/** The five lines of every value cell: the four groups of db/019, then all of them. */
export const PROVINCE_GROUPS = [...PROVINCIAL_ROWS, { key: "total", label: "รวม" }] as const;

export type ProvinceGroupKey = (typeof PROVINCE_GROUPS)[number]["key"];

/** The three waits of the total, in bar and column order. */
export const PROVINCE_WAITS = [
  { key: "waitScreen", label: "รอคัดกรอง" },
  { key: "waitDoctor", label: "รอพบแพทย์" },
  { key: "waitRx", label: "รอรับยา" },
] as const;

export type ProvinceWaitKey = (typeof PROVINCE_WAITS)[number]["key"];

/**
 * One group of one row: averages in minutes with ONE decimal over the n
 * visits with all six step times, weighted by visit (sum of seconds / n).
 * total = the three waits, rounded once from the seconds (it can differ by
 * 0.1 from the sum of the shown waits). Suppressed (or n = 0): every
 * average is null; suppressed also hides n.
 */
export type ProvinceCell = {
  /** Visits used for the averages (shown as ผู้รับบริการ); null when suppressed. */
  n: number | null;
  /** Visits seen by a doctor in the group (n is taken from these); always shown. */
  seen: number;
  waitScreen: number | null;
  waitDoctor: number | null;
  waitRx: number | null;
  total: number | null;
  suppressed: boolean;
};

export type ProvinceRow = {
  /** "YYYY-MM" (a month) or "YYYY-MM-DD" (a day); the total row: the month or "all". */
  key: string;
  /** Days with valid groups in the row. */
  days: number;
  /** Finalized days of the row (with a shown clinic): days < daysWithData = some days not computed yet. */
  daysWithData: number;
  cells: Record<ProvinceGroupKey, ProvinceCell>;
};

export type ProvinceMonth = { month: string; days: number; daysWithData: number };

/** What one request of /opd/province shows (one period, one level). */
export type ProvinceView = {
  shift: ProvincialPeriodKey;
  /** null = level 1 (one row per month). */
  month: string | null;
  /** Months with at least one valid day, newest first (the month select). */
  months: ProvinceMonth[];
  /** First and last day with valid groups in the window ("ข้อมูลถึงวันที่ …"). */
  firstDay: string;
  lastDay: string;
  /** "รวมทุกเดือน" (level 1) or "รวมทั้งเดือน" (level 2). */
  total: ProvinceRow;
  /** Months (level 1) or days (level 2), newest first. */
  rows: ProvinceRow[];
};

export type ProvinceResult =
  | { status: "ok"; data: ProvinceView; notice: string | null }
  | { status: "empty"; message: string };

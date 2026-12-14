// Shared contract of the "แบบจังหวัด" tab (/opd/province), between the data
// layer (src/lib/opd/province.ts, province-stats.ts) and the UI
// (src/components/opd/province/*, src/app/opd/province/*). Client-safe.
// Since db/022 the tab follows the province's standard query ("Query
// มาตรฐาน" of สสจ.): rows = departments (ovst.main_dep), five groups each.
// Definitions and suppression: docs/opd-history.md "แท็บแบบจังหวัด".

import { PROVINCIAL_PERIODS, type ProvincialPeriodKey } from "./history-types";

export { PROVINCIAL_PERIODS, type ProvincialPeriodKey };

/** Target of the total time (ลงทะเบียน -> รับยา, total_alltime), minutes; judged on the shown 1-decimal value. */
export const PROVINCE_TARGET_MINUTES = 120;

/** The month select offers at most this many calendar months, ending with the month of the latest day. */
export const PROVINCE_MAX_MONTHS = 15;

/** The provincial dashboard (its own figures, not ours). */
export const PROVINCE_SITE_URL = "https://datacenter.plkhealth.go.th/opd-wait/";

/** The five lines of every department: visit_oapp x have_lab_xray, then all visits. */
export const PROVINCE_GROUPS = [
  { key: "appt", label: "นัด", short: "นัด" },
  { key: "apptLx", label: "นัด + มี LAB/X-RAY", short: "นัด + LX" },
  { key: "walkIn", label: "มาเอง", short: "มาเอง" },
  { key: "walkInLx", label: "มาเอง + มี LAB/X-RAY", short: "มาเอง + LX" },
  { key: "total", label: "ทั้งหมด", short: "ทั้งหมด" },
] as const;

export type ProvinceGroupKey = (typeof PROVINCE_GROUPS)[number]["key"];

/** The four measures of the standard query, in column order (db/022 column prefixes). */
export const PROVINCE_MEASURES = [
  { key: "screen", label: "รอคัดกรอง", short: "คัดกรอง" },
  { key: "doctor", label: "รอพบแพทย์", short: "แพทย์" },
  { key: "drug", label: "รอรับยา", short: "รับยา" },
  { key: "total", label: "รวมทั้งหมด", short: "รวม" },
] as const;

export type ProvinceMeasureKey = (typeof PROVINCE_MEASURES)[number]["key"];

/** One measure of one cell: the province's COUNT and AVG (minutes, 2 decimals); both null when hidden. */
export type ProvinceMeasure = {
  /** Visits with a value (the province's COUNT of the measure); null when suppressed. */
  n: number | null;
  /** Average minutes (negative values included, as the province); null without values or when suppressed. */
  avg: number | null;
  suppressed: boolean;
};

/** One group of one department (or of all departments) in one period. */
export type ProvinceCell = {
  /** Visits of the group (the province's COUNT of vn); null when suppressed. */
  visits: number | null;
  suppressed: boolean;
  measures: Record<ProvinceMeasureKey, ProvinceMeasure>;
};

export type ProvinceRow = {
  /** Department code (ovst.main_dep), or "all" for the total row. */
  key: string;
  /** kskdepartment.department (the province's opd_name), or "รวมทุกแผนก". */
  name: string;
  cells: Record<ProvinceGroupKey, ProvinceCell>;
};

export type ProvinceMonth = { month: string; days: number };

/** The chosen range: a month of the select, or from..to of the date form. */
export type ProvinceRange = {
  from: string;
  to: string;
  /** "YYYY-MM" when the range was chosen as a month, else null. */
  month: string | null;
};

/** What one request of /opd/province shows (one period, one range). */
export type ProvinceView = {
  shift: ProvincialPeriodKey;
  range: ProvinceRange;
  /** Computed days in the range, and calendar days of the range. */
  days: number;
  calendarDays: number;
  /** Months with computed days, newest first (the month select; at most PROVINCE_MAX_MONTHS). */
  months: ProvinceMonth[];
  /** First and last computed day overall (the limits of the date form). */
  firstDay: string;
  lastDay: string;
  /** Negative values among all values of the four measures (all departments, this period): data quality. */
  negatives: number;
  values: number;
  /** All departments together. */
  total: ProvinceRow;
  /** One row per department with visits in the range, by code. */
  rows: ProvinceRow[];
};

export type ProvinceResult =
  | { status: "ok"; data: ProvinceView; notice: string | null }
  | { status: "empty"; message: string };

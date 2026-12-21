// Shared contract of the "แบบจังหวัด" tab (/opd/province), between the data
// layer (src/lib/opd/province.ts, province-stats.ts) and the UI
// (src/components/opd/province/*, src/app/opd/province/*). Client-safe.
// Since db/022 the tab follows the province's standard query ("Query
// มาตรฐาน" of สสจ.): rows = departments (ovst.main_dep), five groups each.
// Since db/025 the default rows are spclty (สาขา, as the provincial
// dashboard) with the manual's groups A1-A4 / W1-W4, by the manual's or the
// txt query's definition.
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

/** One line of a row: a group, or the total ("total"). period: the only period of the group (A1-W4), else all. */
export type ProvinceGroupDef = { key: string; label: string; short: string; period?: "AM" | "PM" };

/**
 * The lines of every spclty (db/025): the province manual's patient_group
 * A1-A4 / W1-W4, then all visits. A = appointment, W = walk-in; 1 = before
 * 12:00 without an extra test, 2 = from 12:00 without, 3 = before 12:00 with
 * LAB / X-RAY (and, by the manual's definition, a special investigation),
 * 4 = from 12:00 with.
 */
export const SPCLTY_GROUPS: readonly ProvinceGroupDef[] = [
  { key: "A1", label: "A1 นัด เช้า ไม่มีตรวจเพิ่ม", short: "A1", period: "AM" },
  { key: "A2", label: "A2 นัด บ่าย ไม่มีตรวจเพิ่ม", short: "A2", period: "PM" },
  { key: "A3", label: "A3 นัด เช้า มีตรวจเพิ่ม", short: "A3", period: "AM" },
  { key: "A4", label: "A4 นัด บ่าย มีตรวจเพิ่ม", short: "A4", period: "PM" },
  { key: "W1", label: "W1 มาเอง เช้า ไม่มีตรวจเพิ่ม", short: "W1", period: "AM" },
  { key: "W2", label: "W2 มาเอง บ่าย ไม่มีตรวจเพิ่ม", short: "W2", period: "PM" },
  { key: "W3", label: "W3 มาเอง เช้า มีตรวจเพิ่ม", short: "W3", period: "AM" },
  { key: "W4", label: "W4 มาเอง บ่าย มีตรวจเพิ่ม", short: "W4", period: "PM" },
  { key: "total", label: "ทั้งหมด", short: "ทั้งหมด" },
];

/** Rows of the tab: spclty (สาขา, db/025, as the provincial dashboard) or main_dep (แผนก, db/022). */
export const PROVINCE_BASES = [
  { key: "spclty", label: "สาขา (แบบจังหวัด)" },
  { key: "dep", label: "แผนก (เดิม)" },
] as const;

export type ProvinceBasis = (typeof PROVINCE_BASES)[number]["key"];

/** Definitions of the spclty rows (db/025): the province's manual, or its txt query. */
export const PROVINCE_DEFINITIONS = [
  { key: "manual", label: "ตามคู่มือจังหวัด", hint: "ตัด admit, ส่งยาทางไปรษณีย์/ไรเดอร์ = 0 นาที, ตรวจเพิ่มรวมตรวจพิเศษ" },
  { key: "txt", label: "ตาม query จังหวัด (txt)", hint: "ทุก visit, ตรวจเพิ่ม = LAB/X-RAY" },
] as const;

export type ProvinceDefinition = (typeof PROVINCE_DEFINITIONS)[number]["key"];

/** The groups a view shows: the dep groups, or the spclty groups of the chosen period. */
export function provinceGroupsFor(basis: ProvinceBasis, shift: ProvincialPeriodKey): readonly ProvinceGroupDef[] {
  if (basis === "dep") return PROVINCE_GROUPS;
  if (shift === "all") return SPCLTY_GROUPS;
  const period = shift === "am" ? "AM" : "PM";
  return SPCLTY_GROUPS.filter((g) => g.period === undefined || g.period === period);
}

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
  /** Department code (ovst.main_dep) or spclty code, or "all" for the total row. */
  key: string;
  /** kskdepartment.department or spclty.name (the province's opd_name), or "รวมทุกแผนก" / "รวมทุกสาขา". */
  name: string;
  /** By group key (PROVINCE_GROUPS or SPCLTY_GROUPS, both with "total"). */
  cells: Record<string, ProvinceCell>;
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
  basis: ProvinceBasis;
  /** Definition of the spclty rows; always "txt" for the dep rows (the province's query). */
  definition: ProvinceDefinition;
  /** The lines of every row, in order (provinceGroupsFor). */
  groups: readonly ProvinceGroupDef[];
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
  | { status: "empty"; message: string; basis: ProvinceBasis; definition: ProvinceDefinition; shift: ProvincialPeriodKey };

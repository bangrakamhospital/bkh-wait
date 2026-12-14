// Contract of the standard-query part of /opd/history (src/lib/opd/history-std.ts ->
// src/components/opd/history/HistoryStd*.tsx and the Excel file). Client-safe.
// The figures are those of the province's standard query (db/022), exactly as the
// แบบจังหวัด tab shows them (same SQL, same sums, same suppression per row):
// docs/opd-history.md "สถิติย้อนหลังตาม query มาตรฐาน".

import type { ProvinceCell } from "./province-types";
import type { ProvincialPeriodKey, StepsGroupKey } from "./history-types";

/** One line: a department, all departments, or a day / month of the trend; the cell of the page's group. */
export type HistoryStdLine = {
  /** Department code, "all", or "YYYY-MM-DD" / "YYYY-MM" (trend). */
  key: string;
  name: string;
  /** Computed days of the line (trend points; the others: the period's). */
  days: number;
  cell: ProvinceCell;
};

export type HistoryStd = {
  from: string;
  to: string;
  shift: ProvincialPeriodKey;
  group: StepsGroupKey;
  /** Days with standard figures in from..to, and calendar days. */
  days: number;
  calendarDays: number;
  granularity: "day" | "month";
  /** All departments together (the hospital). */
  total: HistoryStdLine;
  /** One line per department (ovst.main_dep) with visits in the period and shift, by code. */
  departments: HistoryStdLine[];
  /** The hospital per day / month, oldest first (only points with computed days). */
  trend: HistoryStdLine[];
  /** Negative values of the four measures (all departments, this shift; all groups) and all values. */
  negatives: number;
  values: number;
};

/** null = db/022 has no computed day yet. */
export type HistoryStdResult = HistoryStd | null;

import {
  PROVINCE_TARGET_MINUTES,
  type ProvinceBasis,
  type ProvinceCell,
  type ProvinceDefinition,
  type ProvinceRange,
  type ProvincialPeriodKey,
} from "@/lib/opd/province-types";

/** The choices of a view that every link keeps. */
export type ProvinceMode = { shift: ProvincialPeriodKey; basis: ProvinceBasis; definition: ProvinceDefinition };
import { fmtThaiDate, fmtThaiMonth } from "../history/historyFormat";

/** Link of the tab with these choices (ทั้งวัน, สาขา, ตามคู่มือ and the default month leave their parameter out). */
export function provinceHref({
  shift,
  basis = "spclty",
  definition = "manual",
  month,
  from,
  to,
}: {
  shift: ProvincialPeriodKey;
  basis?: ProvinceBasis;
  definition?: ProvinceDefinition;
  month?: string | null;
  from?: string | null;
  to?: string | null;
}): string {
  const q = new URLSearchParams();
  if (basis === "dep") q.set("by", "dep");
  else if (definition === "txt") q.set("def", "txt");
  if (shift !== "all") q.set("shift", shift);
  if (from && to) {
    q.set("from", from);
    q.set("to", to);
  } else if (month) q.set("month", month);
  const s = q.toString();
  return s ? `/opd/province?${s}` : "/opd/province";
}

/** The same range with other choices. */
export const rangeHref = (mode: ProvinceMode, r: ProvinceRange) =>
  r.month ? provinceHref({ ...mode, month: r.month }) : provinceHref({ ...mode, from: r.from, to: r.to });

/** "ธันวาคม 2569 (1 - 13 ธ.ค. 2569)" or "1 ธ.ค. 2569 - 13 ธ.ค. 2569". */
export function rangeLabel(r: ProvinceRange): string {
  const span = r.from === r.to ? fmtThaiDate(r.from) : `${fmtThaiDate(r.from)} - ${fmtThaiDate(r.to)}`;
  return r.month ? `${fmtThaiMonth(r.month)} (${span})` : span;
}

/** Minutes with one decimal and the unit: "96.3 นาที". */
export const fmtMin = (v: number): string => `${fmtAvg(v)} นาที`;

/** Minutes with one decimal ("-12.3" for a negative average). */
export function fmtAvg(v: number): string {
  return v.toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** The shown total time is judged, so 120.04 (shown 120.0) passes. */
export function verdictOf(total: number | null): "pass" | "fail" | null {
  if (total === null) return null;
  return Math.round(total * 10) / 10 > PROVINCE_TARGET_MINUTES ? "fail" : "pass";
}

export type ProvinceCellState = "ok" | "suppressed" | "none";

export function cellState(c: ProvinceCell): ProvinceCellState {
  if (c.suppressed) return "suppressed";
  return c.visits === null || c.visits === 0 ? "none" : "ok";
}

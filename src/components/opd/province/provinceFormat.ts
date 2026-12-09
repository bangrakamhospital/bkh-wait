import { PROVINCE_TARGET_MINUTES, type ProvinceCell, type ProvincialPeriodKey } from "@/lib/opd/province-types";
import { THAI_MONTHS_SHORT } from "../history/historyFormat";

/** Link of the tab with these choices (ทั้งวัน and ทุกเดือน leave their parameter out). */
export function provinceHref({ shift, month }: { shift: ProvincialPeriodKey; month: string | null }): string {
  const q = new URLSearchParams();
  if (shift !== "all") q.set("shift", shift);
  if (month) q.set("month", month);
  const s = q.toString();
  return s ? `/opd/province?${s}` : "/opd/province";
}

/** Short labels of the groups for phones (LX explained below the cards). */
export const SHORT_GROUP_LABELS = {
  appt: "นัด",
  apptLx: "นัด + LX",
  walkIn: "มาเอง",
  walkInLx: "มาเอง + LX",
  total: "รวม",
} as const;

/** ISO weekday index 0 = Sunday (Date.getUTCDay). */
const WEEKDAY_SHORT = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

/** "2026-12-01" -> "อ. 1 ธ.ค." */
export function fmtDayShort(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAY_SHORT[weekday]} ${d} ${THAI_MONTHS_SHORT[m - 1]}`;
}

/** The value shown for the total is judged, so 120.04 (shown 120.0) passes. */
export function verdictOf(total: number | null): "pass" | "fail" | null {
  if (total === null) return null;
  return Math.round(total * 10) / 10 > PROVINCE_TARGET_MINUTES ? "fail" : "pass";
}

export type ProvinceCellState = "ok" | "suppressed" | "none";

export function cellState(c: ProvinceCell): ProvinceCellState {
  if (c.suppressed) return "suppressed";
  return c.n === null || c.n === 0 ? "none" : "ok";
}

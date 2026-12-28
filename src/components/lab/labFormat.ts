import type { LabPeriod } from "@/lib/lab/types";
import { fmtNum } from "../format";
import { fmtPeriodRange, fmtThaiMonth } from "../opd/history/historyFormat";

export const dash = "-";

export const numText = (v: number | null): string => (v === null ? dash : fmtNum(v));

/** 12.3 -> "12.3%" (one decimal at most); null -> "-". */
export const pctText = (v: number | null): string => (v === null ? dash : `${fmtNum(v)}%`);

/** Minutes, whole numbers (a median of an even count may be x.5). */
export const minText = (v: number | null): string => (v === null ? dash : fmtNum(Math.round(v * 10) / 10));

const bahtFmt = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 0 });
export const bahtText = (v: number): string => bahtFmt.format(v);

/** Small cells (1..4) are shown as this. */
export const SMALL_TEXT = "<5";
export const SMALL_NOTE = "<5 = มีน้อยกว่า 5 รายการ จึงไม่แสดงตัวเลข";

export function periodLabel(p: LabPeriod): string {
  if (p.mode === "month") return fmtThaiMonth(p.from.slice(0, 7));
  if (p.mode === "fy") return `ปีงบประมาณ ${p.fyBE} (${fmtPeriodRange(p.from, p.to)})`;
  return fmtPeriodRange(p.from, p.to);
}

export const fyLabel = (p: LabPeriod): string => `สะสมปีงบ ${p.fyBE}`;

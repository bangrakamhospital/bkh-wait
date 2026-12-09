import {
  PROVINCIAL_TARGET_MINUTES,
  type HistoryChange,
  type HistoryNoLab,
  type HistorySegment,
  type HistorySteps,
  type ProvincialCell,
} from "@/lib/opd/history-types";
import { fmtNum } from "../../format";

/** What "ไม่มีแลป" means (definitions, notes, Excel). */
export const NO_LAB_MEANING = "ไม่มีแลป = visit ที่ไม่มีการสั่งตรวจทางห้องปฏิบัติการ";

export type NoLabState = "ok" | "suppressed" | "notCalculated" | "none";

/** Display of "รวม (ไม่มีแลป)": a value, hidden, not computed yet (no day with its data), or no such visit. */
export function noLabState(s: HistoryNoLab): NoLabState {
  if (s.suppressed) return "suppressed";
  if (s.totalMinutes !== null) return "ok";
  return s.base === 0 ? "notCalculated" : "none";
}

/** "x จาก y ราย" of "รวม (ไม่มีแลป)", or null when hidden. */
export function noLabCountText(s: HistoryNoLab): string | null {
  return s.n === null || s.base === null ? null : `${fmtNum(s.n)} จาก ${fmtNum(s.base)} ราย`;
}

/** Note when some days have no "รวม (ไม่มีแลป)" yet; null when every day has it. */
export function noLabDaysNote(daysWithData: number, daysWithoutNoLab: number): string | null {
  if (daysWithoutNoLab <= 0) return null;
  return `“รวม (ไม่มีแลป)” คำนวณได้ ${fmtNum(Math.max(0, daysWithData - daysWithoutNoLab))} จาก ${fmtNum(daysWithData)} วัน วันที่เหลือยังไม่ได้คำนวณ จึงไม่นับในช่องนี้`;
}

export const SUPPRESSED_TEXT = "ปกปิด";
/** Why a value is hidden: also applies to groups that are not small themselves. */
export const SUPPRESSED_NOTE =
  "ปกปิด = กลุ่มนั้นมีข้อมูลน้อยกว่า 5 ราย หรือปกปิดเพิ่มเพื่อไม่ให้คำนวณย้อนหากลุ่มเล็กได้ จึงอาจปกปิดกลุ่มที่มีผู้ป่วยมากด้วย (ไม่ใช่ 0)";

export const THAI_MONTHS = [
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
export const THAI_MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
/** Index = ISO weekday (1 = Monday). */
export const WEEKDAY_NAMES = ["", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์", "อาทิตย์"];

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" -> UTC milliseconds (never the browser's local zone). */
export function dateMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function msToIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  return msToIso(dateMs(iso) + n * DAY_MS);
}

/** Calendar days from a to b inclusive. */
export function daysInclusive(a: string, b: string): number {
  return Math.round((dateMs(b) - dateMs(a)) / DAY_MS) + 1;
}

export function clampIso(iso: string, min: string, max: string): string {
  return iso < min ? min : iso > max ? max : iso;
}

/** "2026-11-03" -> "3 พ.ย. 2569" */
export function fmtThaiDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${THAI_MONTHS_SHORT[m - 1]} ${y + 543}`;
}

/** "2026-11" -> "พฤศจิกายน 2569" */
export function fmtThaiMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${THAI_MONTHS[m - 1]} ${y + 543}`;
}

/** "2026-11" -> "พ.ย. 69" */
export function fmtThaiMonthShort(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${THAI_MONTHS_SHORT[m - 1]} ${String(y + 543).slice(-2)}`;
}

/** Fiscal year (Buddhist era) of a date: 1 Oct - 30 Sep. */
export function fiscalYearOf(iso: string): number {
  const [y, m] = iso.split("-").map(Number);
  return y + (m >= 10 ? 1 : 0) + 543;
}

export function fmtPeriodRange(from: string, to: string): string {
  return from === to ? fmtThaiDate(from) : `${fmtThaiDate(from)} - ${fmtThaiDate(to)}`;
}

/** Average to show/plot: null when suppressed or missing. */
export function visibleAvg(s: HistorySegment): number | null {
  return s.suppressed ? null : s.avgMinutes;
}

export const roundMin = (v: number): string => fmtNum(Math.round(v));

/** Text of one statistic: suppressed -> notice, missing -> "-". */
export function statText(s: HistorySegment, key: "avgMinutes" | "medianMinutes" | "p90Minutes"): string {
  if (s.suppressed) return SUPPRESSED_TEXT;
  const v = s[key];
  return v === null ? "-" : roundMin(v);
}

/** Plain "n/base" text (no percentage). */
export function nOfBaseText(s: HistorySegment): string {
  if (s.suppressed) return `ปกปิด (จาก ${fmtNum(s.base)})`;
  return `${s.n === null ? "-" : fmtNum(s.n)}/${fmtNum(s.base)}`;
}

export type ChangeKind = "none" | "na" | "same" | "faster" | "slower";

export function describeChange(change: HistoryChange | null): { kind: ChangeKind; text: string } {
  if (change === null) return { kind: "none", text: "ไม่มีช่วงเปรียบเทียบ" };
  const c = change.changeMinutes;
  if (c === null) return { kind: "na", text: "เปรียบเทียบไม่ได้" };
  if (c === 0) return { kind: "same", text: "เท่าเดิม" };
  const abs = fmtNum(Math.abs(c));
  return c < 0 ? { kind: "faster", text: `เร็วขึ้น ${abs} นาที` } : { kind: "slower", text: `ช้าลง ${abs} นาที` };
}

/** Every item with the highest visible value; null when fewer than 2 can be compared or all are equal. */
export function slowestOf<T>(items: T[], value: (x: T) => number | null): { items: T[]; value: number } | null {
  const vis = items.flatMap((item) => {
    const v = value(item);
    return v === null ? [] : [{ item, value: v }];
  });
  if (vis.length < 2) return null;
  const max = Math.max(...vis.map((v) => v.value));
  const top = vis.filter((v) => v.value === max);
  return top.length === vis.length ? null : { items: top.map((v) => v.item), value: max };
}

export function niceMax(v: number): number {
  if (v <= 10) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.ceil(v / p) * p;
}

export type ClinicSortKey = "screen" | "rx" | "seen";

/** Sort clinics by a key; suppressed or missing averages always last. */
export function sortClinics<T extends { seen: number; screenToDoctor: HistorySegment; doctorToRx: HistorySegment }>(
  clinics: T[],
  key: ClinicSortKey,
  dir: "desc" | "asc" = "desc",
): T[] {
  const val = (c: T): number | null =>
    key === "seen" ? c.seen : visibleAvg(key === "screen" ? c.screenToDoctor : c.doctorToRx);
  return [...clinics].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return dir === "desc" ? vb - va : va - vb;
  });
}

/** Short column headers of the six-line summary, same order as SERVICE_STEPS. */
export const SHORT_STEP_LABELS = ["รอซักประวัติ", "ซักประวัติ", "รอตรวจ", "ตรวจ", "รอรับยา"] as const;
export const SHORT_TOTAL_LABEL = "รวม";

/** "1 ชม. 45 นาที" for 60 minutes or more, else null. */
export function hoursMinutesText(minutes: number): string | null {
  if (minutes < 60) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${fmtNum(h)} ชม.` : `${fmtNum(h)} ชม. ${m} นาที`;
}

export type StepsState = "ok" | "suppressed" | "notCalculated" | "noComplete";

/** Which of the four displays a six-line summary gets. 0 minutes is a real value. */
export function stepsState(s: HistorySteps, daysWithoutSteps: number): StepsState {
  if (s.suppressed) return "suppressed";
  if (s.steps !== null && s.totalMinutes !== null) return "ok";
  return s.base === 0 && daysWithoutSteps > 0 ? "notCalculated" : "noComplete";
}

/** Below this whole percentage of seen patients, the six-line average is marked "ข้อมูลน้อย". Page rule, not official. */
export const LOW_SHARE_PERCENT = 30;

export type StepsShare =
  | { suppressed: true; base: number }
  | { suppressed: false; n: number; base: number; percent: number | null; percentText: string | null; low: boolean };

/** Count and share of the six-line summary. Suppressed: no percentage, no badge (they would reveal n). */
export function stepsShare(s: HistorySteps): StepsShare {
  if (s.suppressed || s.n === null) return { suppressed: true, base: s.base };
  const percent = s.base > 0 ? Math.round((s.n / s.base) * 100) : null;
  const percentText = percent === null ? null : s.n > 0 && percent === 0 ? "น้อยกว่า 1%" : `${fmtNum(percent)}%`;
  return { suppressed: false, n: s.n, base: s.base, percent, percentText, low: percent !== null && percent < LOW_SHARE_PERCENT };
}

/** visit counts of days closed before the off-site rule may still include a few such visits. */
export const OFFSITE_HISTORY_NOTE =
  "visit ที่บันทึกใน HOSxP ว่ารับบริการนอกโรงพยาบาล ไม่นำมาคิดเวลารอคอยและจำนวนผู้พบแพทย์ (วันที่ปิดยอดก่อนมีการปรับนี้ จำนวนผู้ป่วยและเวลารอในรายงานเดิมอาจรวมรายการเหล่านี้อยู่บ้าง)";

export const LOW_SHARE_LABEL = "ข้อมูลน้อย";
export const LOW_SHARE_NOTE = `${LOW_SHARE_LABEL} = ใช้คิดเวลาเฉลี่ยได้ไม่ถึง ${LOW_SHARE_PERCENT}% ของผู้ป่วยที่พบแพทย์ จึงไม่ควรใช้แทนทั้งแผนกหรือเทียบกับแผนกอื่น (${LOW_SHARE_PERCENT}% เป็นเกณฑ์ของหน้านี้ ไม่ใช่เกณฑ์ทางการ)`;
export const COUNT_COLUMN_LABEL = "ผู้ป่วยที่ใช้คิดเวลาเฉลี่ย";
export const COUNT_EXPLAIN = `ช่อง “${COUNT_COLUMN_LABEL}” บอกว่าเวลาเฉลี่ยคิดจากผู้ป่วยกี่ราย จากผู้ป่วยที่พบแพทย์ทั้งหมด (นับเป็นครั้งที่มารับบริการ) ผู้ป่วยที่มีเวลาไม่ครบทุกขั้นตอนจะไม่อยู่ในค่าเฉลี่ย`;

// ---------------------------------------------------------------------------
// "แบบจังหวัด" (provincial groups, db/019): page, notes and Excel share these
// ---------------------------------------------------------------------------

const oneDecimal = new Intl.NumberFormat("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** 63.1 -> "63.1", 63 -> "63.0" (the provincial table always shows one decimal). */
export const fmtMin1 = (v: number): string => oneDecimal.format(v);

/** "(1 ชม. 3 นาที)" text of a one-decimal average of 60 minutes or more, else null. */
export const hoursText1 = (v: number): string | null => hoursMinutesText(Math.round(v));

export type ProvincialVerdict = "pass" | "fail";

/** Against the provincial target, judged on the SHOWN one-decimal total (120.0 passes, 120.1 does not). */
export function provincialVerdict(total: number | null): ProvincialVerdict | null {
  if (total === null) return null;
  return Number(total.toFixed(1)) <= PROVINCIAL_TARGET_MINUTES ? "pass" : "fail";
}

export const PROVINCIAL_VERDICT_TEXT: Record<ProvincialVerdict, string> = {
  pass: `ไม่เกิน ${PROVINCIAL_TARGET_MINUTES}`,
  fail: `เกิน ${PROVINCIAL_TARGET_MINUTES}`,
};

export type ProvincialState = "ok" | "suppressed" | "none";

/** A value, hidden, or no visit with all times in the group. */
export function provincialState(c: ProvincialCell): ProvincialState {
  if (c.suppressed) return "suppressed";
  return c.total === null ? "none" : "ok";
}

export const PROVINCIAL_WAIT_LABELS = {
  waitScreen: "รอคัดกรอง",
  waitDoctor: "รอพบแพทย์",
  waitRx: "รอรับยา",
} as const;

export const PROVINCIAL_WAIT_KEYS = ["waitScreen", "waitDoctor", "waitRx"] as const;

/** Definitions (page footnotes and Excel), in this order. */
export const PROVINCIAL_NOTES = [
  "เช้า = ลงทะเบียนก่อน 12:00 น. บ่าย = ลงทะเบียนตั้งแต่ 12:00 น. ทั้งวัน = เช้า + บ่าย",
  "นัด = HOSxP บันทึกประเภทการมาว่ามาตามนัด (ovstist 02) ค่าอื่นหรือไม่ได้บันทึก = มาเอง",
  "มี LAB/X-RAY/ตรวจพิเศษ = มีอย่างน้อยหนึ่งอย่างใน visit นั้น: สั่งตรวจแลปที่มีรายการตรวจ, สั่ง X-ray ที่ไม่ถูกยกเลิก หรือมีค่าตรวจพิเศษ (หมวดค่าใช้จ่าย 09)",
  "รอคัดกรอง = ลงทะเบียน → เริ่มซักประวัติ, รอพบแพทย์ = ซักประวัติเสร็จ → แพทย์เริ่มตรวจ, รอรับยา = แพทย์ตรวจเสร็จ → เภสัชกรจ่ายยาให้ผู้ป่วย",
  `รวม = รอคัดกรอง + รอพบแพทย์ + รอรับยา เกณฑ์ไม่เกิน ${PROVINCIAL_TARGET_MINUTES} นาที ตัดสินจากค่าที่แสดง (ทศนิยม 1 ตำแหน่ง)`,
  "ค่าเฉลี่ยถ่วงตามจำนวนครั้ง (ผลรวมเวลาของทุกครั้ง ÷ จำนวนครั้ง) แต่ละช่องปัดแยกกัน รวมจึงอาจต่างจากผลบวกของสามช่องได้ 0.1 นาที",
  "นับทุกห้องตรวจของโรงพยาบาล (รวมห้องที่ไม่แสดงในตารางแผนก) ไม่รวม ER และผู้รับบริการนอกสถานที่ ตัวเลขจึงอาจต่างจากภาพรวมทุกแผนกด้านบน",
] as const;

/** Footnote: the two steps that are not in the total, with their averages when shown. */
export function provincialLeftOutNote(c: ProvincialCell): string {
  const v = (x: number | null) => (x === null ? "" : ` (เฉลี่ย ${fmtMin1(x)} นาที)`);
  return `เวลาซักประวัติ${v(c.screen)} และเวลาที่แพทย์ตรวจ${v(c.doctor)} ไม่นับใน “รวม”`;
}

/** Footnote: visits with all times vs visits seen; null when hidden. */
export function provincialCountNote(c: ProvincialCell): string | null {
  if (c.n === null) return null;
  const pct = c.seen > 0 ? Math.round((c.n / c.seen) * 100) : null;
  return `คิดเฉพาะผู้ป่วยที่มีเวลาครบทุกขั้นตอน ${fmtNum(c.n)} จาก ${fmtNum(c.seen)} รายที่พบแพทย์${pct === null ? "" : ` (${fmtNum(pct)}%)`}`;
}

/** Note when some days have no groups yet; null when every day has them. */
export function provincialDaysNote(daysWithData: number, daysWithGroups: number): string | null {
  if (daysWithGroups >= daysWithData) return null;
  return `ตารางแบบจังหวัดคำนวณได้ ${fmtNum(daysWithGroups)} จาก ${fmtNum(daysWithData)} วัน วันที่เหลือยังไม่ได้คำนวณ จึงไม่นับในตารางนี้`;
}

// ---------------------------------------------------------------------------
// "เวลาแลป" (lab and X-ray turnaround, db/020): page, notes and Excel share these
// ---------------------------------------------------------------------------

/** Whole percent as "12%", "-" without a value. */
export const pctText = (v: number | null): string => (v === null ? "-" : `${fmtNum(v)}%`);

/** Note when some days have no lab turnaround yet; null when every day has it. */
export function labTatDaysNote(daysWithData: number, daysWithLab: number): string | null {
  if (daysWithLab >= daysWithData) return null;
  return `เวลาแลปคำนวณได้ ${fmtNum(daysWithLab)} จาก ${fmtNum(daysWithData)} วัน วันที่เหลือยังไม่ได้คำนวณ จึงไม่นับในตารางนี้`;
}

/** Definitions of the lab table (page footnotes and Excel), in this order. */
export const LAB_TAT_NOTES = [
  "นับทุก visit ผู้ป่วยนอกที่มีใบสั่งแลปของโรงพยาบาล ทั้งที่พบแพทย์และไม่พบแพทย์ (เช่น มาเจาะเลือดอย่างเดียว) ไม่ใช่เฉพาะผู้ที่มีเวลาครบทุกขั้นตอน ไม่รวม ER และผู้รับบริการนอกสถานที่",
  "ไม่นับใบสั่งที่ไม่มีรายการตรวจ ใบสั่งที่ถูก reject ใบสั่ง “08 - EXTERNAL LAB” (ส่งตรวจภายนอก ได้ผลเป็นวัน) และ “LAB รายงานผลเอง” (หน่วยงานบันทึกผลเอง)",
  "คิดต่อ visit: รอรับสิ่งส่งตรวจ = เวลาสั่งแลปแรก → เวลาที่แลปรับสิ่งส่งตรวจแรก, แลปดำเนินการ = รับสิ่งส่งตรวจแรก → ยืนยันผลรายการสุดท้าย, รวม = สั่งแลปแรก → ยืนยันผลรายการสุดท้าย",
  "เวลาได้ผล = เวลารายงานผลที่ยืนยันใน HOSxP (ไม่ใช้เวลาล็อกผลอัตโนมัติ) visit ที่ไม่มีเวลาใดเวลาหนึ่งไม่นับในช่องนั้น จำนวนรายจึงต่างกันได้ในแต่ละช่อง",
  "ตัดค่าที่ติดลบหรือเกิน 8 ชั่วโมงออก (นับไว้ใน “ตัดออก”) ค่าเฉลี่ยถ่วงตามจำนวนครั้ง (ผลรวมเวลาของทุกครั้ง ÷ จำนวนครั้ง)",
  "เกิน 60 / 120 นาที = ร้อยละของ visit ที่ “รวม สั่ง→ได้ผล” นานกว่า 60 / 120 นาที",
  "เช้า = ลงทะเบียนก่อน 12:00 น. บ่าย = ตั้งแต่ 12:00 น. นัด = HOSxP บันทึกว่ามาตามนัด (ovstist 02) ค่าอื่น = มาเอง",
] as const;

/** Definitions of the X-ray block (page and Excel). */
export const XRAY_TAT_NOTES = [
  "ขอ → รับเข้าห้อง X-ray = เวลาที่ส่งคำขอ X-ray แรกของ visit → เวลาที่ HOSxP บันทึกว่ารับคำขอ (accept) ล่าสุด ยังไม่ได้ยืนยันว่าเป็นเวลาที่ถ่ายภาพจริง ไม่นับคำขอที่ถูกยกเลิก",
  "HOSxP ของโรงพยาบาลยังไม่มีเวลาได้ผล X-ray (เวลาถ่ายเสร็จ เวลาอ่านผล และเวลาจาก PACS ว่างทั้งหมด) จึงวัดถึงได้ผลไม่ได้ หากต้องการวัด ต้องบันทึกเวลาถ่ายเสร็จ (examined) และเวลารายงานผล (report) ใน HOSxP หรือเชื่อมเวลาจาก PACS",
] as const;

import { LAB_TABS, type LabMode, type LabPeriod, type LabTab } from "./types";

/**
 * Period of the lab dashboard (pure): URL parameters -> the days shown and
 * the fiscal year they belong to. Dates are "YYYY-MM-DD" calendar days of
 * Asia/Bangkok (UTC arithmetic on them is exact). Parameters:
 *   ?from=YYYY-MM-DD&to=YYYY-MM-DD  a range (at most LAB_MAX_RANGE_DAYS)
 *   ?fy=2570&month=YYYY-MM          a month (of that fiscal year)
 *   ?fy=2570                        the whole fiscal year (month empty)
 *   ?month=YYYY-MM                  a month
 *   nothing                         the month of the newest computed day
 * Everything is cut to the computed days (minDate..maxDate). A bad value
 * gives the default and a notice.
 */

export const LAB_MAX_RANGE_DAYS = 366;

export type LabParams = Record<string, string | string[] | undefined>;

const DAY_MS = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function isRealDate(v: string | undefined): v is string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const ms = toMs(v);
  return !Number.isNaN(ms) && toDate(ms) === v;
}

const isMonth = (v: string | undefined): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export const single = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export const countDays = (from: string, to: string): number => Math.round((toMs(to) - toMs(from)) / DAY_MS) + 1;

/** ISO weekday index 0 = Monday ... 6 = Sunday. */
export const weekdayIndex = (d: string): number => (new Date(toMs(d)).getUTCDay() + 6) % 7;

/** Fiscal year (Buddhist era) of a date: 1 Oct - 30 Sep. */
export function fiscalYearOf(d: string): number {
  const [y, m] = d.split("-").map(Number);
  return y + (m >= 10 ? 1 : 0) + 543;
}

/** First and last day of a fiscal year (Buddhist era). */
export function fiscalRange(fyBE: number): { from: string; to: string } {
  const y = fyBE - 543;
  return { from: `${y - 1}-10-01`, to: `${y}-09-30` };
}

function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split("-").map(Number);
  return { from: `${ym}-01`, to: toDate(Date.UTC(y, m, 0)) };
}

/** Months "YYYY-MM" of from..to, ascending. */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const last = to.slice(0, 7);
  for (;;) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    if (ym > last) break;
    out.push(ym);
    if (++m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

const clip = (from: string, to: string, min: string, max: string) => ({ from: from < min ? min : from, to: to > max ? max : to });

export function parseTab(v: string | undefined): LabTab {
  return LAB_TABS.some((t) => t.key === v) ? (v as LabTab) : "overview";
}

/**
 * -> { period, notice }. minDate / maxDate: first and last computed day
 * (both set: the caller handles "no data").
 */
export function resolveLabPeriod(params: LabParams, minDate: string, maxDate: string): { period: LabPeriod; notice: string | null } {
  const fromP = single(params.from);
  const toP = single(params.to);
  const monthP = single(params.month);
  const fyP = single(params.fy);
  let notice: string | null = null;

  const build = (mode: LabMode, from: string, to: string): LabPeriod => {
    const fyBE = fiscalYearOf(to);
    const fy = clip(fiscalRange(fyBE).from, fiscalRange(fyBE).to, minDate, maxDate);
    return { mode, from, to, fyBE, fyFrom: fy.from, fyTo: fy.to };
  };
  const fallback = () => {
    const m = monthRange(maxDate.slice(0, 7));
    const r = clip(m.from, m.to, minDate, maxDate);
    return build("month", r.from, r.to);
  };

  if (fromP || toP) {
    if (!isRealDate(fromP) || !isRealDate(toP) || fromP > toP) {
      notice = "ช่วงวันที่ไม่ถูกต้อง จึงแสดงเดือนล่าสุดที่มีข้อมูลแทน";
    } else if (countDays(fromP, toP) > LAB_MAX_RANGE_DAYS) {
      notice = `ช่วงวันที่ยาวเกิน ${LAB_MAX_RANGE_DAYS} วัน จึงแสดงเดือนล่าสุดที่มีข้อมูลแทน`;
    } else {
      const r = clip(fromP, toP, minDate, maxDate);
      if (r.from <= r.to) return { period: build("range", r.from, r.to), notice: null };
      notice = "ช่วงวันที่ที่เลือกยังไม่มีข้อมูล จึงแสดงเดือนล่าสุดที่มีข้อมูลแทน";
    }
    return { period: fallback(), notice };
  }

  let fyBE: number | null = null;
  if (fyP !== undefined) {
    const n = Number(fyP);
    if (/^\d{4}$/.test(fyP) && n >= fiscalYearOf(minDate) && n <= fiscalYearOf(maxDate)) fyBE = n;
    else notice = "ปีงบประมาณที่เลือกยังไม่มีข้อมูล จึงแสดงเดือนล่าสุดที่มีข้อมูลแทน";
  }

  if (isMonth(monthP) && (fyBE === null || fiscalYearOf(`${monthP}-01`) === fyBE)) {
    const m = monthRange(monthP);
    const r = clip(m.from, m.to, minDate, maxDate);
    if (r.from <= r.to) return { period: build("month", r.from, r.to), notice };
    notice = "เดือนที่เลือกยังไม่มีข้อมูล จึงแสดงเดือนล่าสุดที่มีข้อมูลแทน";
    return { period: fallback(), notice };
  }
  if (monthP !== undefined && fyBE === null && !isMonth(monthP)) notice = "เดือนไม่ถูกต้อง จึงแสดงเดือนล่าสุดที่มีข้อมูลแทน";

  if (fyBE !== null) {
    const f = fiscalRange(fyBE);
    const r = clip(f.from, f.to, minDate, maxDate);
    // ?fy= with month given (but of another fiscal year) or month empty = the whole fiscal year
    return { period: build("fy", r.from, r.to), notice };
  }
  return { period: fallback(), notice };
}

/** URL query of a period (and tab), for links that keep it. */
export function periodQuery(p: Pick<LabPeriod, "mode" | "from" | "to" | "fyBE">, tab?: LabTab): string {
  const q = new URLSearchParams();
  if (p.mode === "range") {
    q.set("from", p.from);
    q.set("to", p.to);
  } else {
    q.set("fy", String(p.fyBE));
    if (p.mode === "month") q.set("month", p.from.slice(0, 7));
  }
  if (tab && tab !== "overview") q.set("tab", tab);
  return q.toString();
}

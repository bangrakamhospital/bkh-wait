import { weekdayIndex } from "./period";
import { LAB_DEPTS, LAB_MIN_N, type Histogram, type LabDept, type LabHeatmap, type LabKpis } from "./types";

/**
 * Pure statistics of the lab dashboard (tests: test/lab-stats.test.mjs).
 * Histograms are [minute, count] pairs (minutes ascending, counts > 0) summed
 * from db/026 lab_day_tat over a range.
 */

/** Sum of the counts. */
export const histN = (h: Histogram): number => h.reduce((n, [, c]) => n + c, 0);

/** The value at 0-based rank `k` of the sorted values the histogram stands for. */
function valueAt(h: Histogram, k: number): number {
  let seen = 0;
  for (const [m, c] of h) {
    seen += c;
    if (k < seen) return m;
  }
  return h[h.length - 1][0];
}

/** Median (mean of the two middle values for an even count); null when empty. */
export function histMedian(h: Histogram): number | null {
  const n = histN(h);
  if (n === 0) return null;
  return n % 2 ? valueAt(h, (n - 1) / 2) : (valueAt(h, n / 2 - 1) + valueAt(h, n / 2)) / 2;
}

/** Nearest-rank percentile (0 < p <= 1); null when empty. */
export function histPercentile(h: Histogram, p: number): number | null {
  const n = histN(h);
  if (n === 0) return null;
  return valueAt(h, Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1)));
}

/** Values <= target. */
export const histWithin = (h: Histogram, target: number): number => h.reduce((n, [m, c]) => n + (m <= target ? c : 0), 0);

/** a / b x 100 rounded to 0.1; null when b = 0. */
export const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** 1..LAB_MIN_N-1 (0 is empty, never small). */
export const isSmall = (n: number): boolean => n > 0 && n < LAB_MIN_N;

/** Rows of (minute, count) of one key -> sorted histogram, counts of equal minutes added. */
export function toHistogram(rows: { m: number; c: number }[]): Histogram {
  const map = new Map<number, number>();
  for (const r of rows) if (r.c > 0) map.set(r.m, (map.get(r.m) ?? 0) + r.c);
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
}

/** Days with their receive hours -> average orders per weekday and hour (pure). */
export function buildHeatmap(days: { day: string; hours: number[] }[]): LabHeatmap {
  const count = Array(7).fill(0) as number[];
  const sums = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  for (const d of days) {
    const w = weekdayIndex(d.day);
    count[w] += 1;
    for (let h = 0; h < 24; h++) sums[w][h] += d.hours[h] ?? 0;
  }
  const avg = sums.map((row, w) => row.map((s) => (count[w] ? Math.round((s / count[w]) * 10) / 10 : 0)));
  return { days: count, avg, max: Math.max(0, ...avg.flat()) };
}

/** Aggregates of one range as read from db/026 (see read.ts). */
export interface RangeSums {
  days: number;
  orders: number;
  items: number;
  /** Histograms of group ALL per department. */
  allHist: Record<LabDept, Histogram>;
  aborted: number;
  critical: number;
  abnormal: number;
  resulted: number;
}

/** KPI cards of a range (pure). opdTarget: minutes of the OPD target. */
export function buildKpis(s: RangeSums, opdTarget: number): LabKpis {
  const opd = s.allHist.OPD;
  const opdN = histN(opd);
  const medianMin = Object.fromEntries(LAB_DEPTS.map((d) => [d, histMedian(s.allHist[d])])) as Record<LabDept, number | null>;
  return {
    days: s.days,
    orders: s.orders,
    items: s.items,
    opdN,
    opdWithinPct: pct(histWithin(opd, opdTarget), opdN),
    medianMin,
    aborted: s.aborted,
    abortPct: pct(s.aborted, s.orders + s.aborted),
    critical: s.critical,
    abnormal: s.abnormal,
    resulted: s.resulted,
    abnormalPct: pct(s.abnormal, s.resulted),
  };
}

/** pttype.hipdata_code -> display group (same groups as bkh-kpi :82 overview). */
export const PTTYPE_GROUPS: readonly { code: string; name: string; hipdata: readonly string[] }[] = [
  { code: "UC", name: "สิทธิ UC", hipdata: ["UCS"] },
  { code: "OFC", name: "สิทธิข้าราชการ", hipdata: ["OFC"] },
  { code: "SSS", name: "สิทธิประกันสังคม", hipdata: ["SSS", "SSI"] },
  { code: "LGO", name: "สิทธิ อปท", hipdata: ["LGO"] },
  { code: "CSH", name: "ชำระเงิน", hipdata: ["CSH"] },
  { code: "INS", name: "พ.ร.บ.ผู้ประสบภัยจากรถ", hipdata: ["INS"] },
  { code: "NR", name: "สิทธิต่างด้าว", hipdata: ["NRD", "NRH"] },
  { code: "GOV", name: "สิทธิเบิกหน่วยงานอื่น", hipdata: ["BKK", "BMT", "SRT", "PTY", "PVT", "STP", "A2"] },
];
export const OTHER_PTTYPE_GROUP = { code: "OTHER", name: "อื่นๆ/ไม่ระบุ" };

export function pttypeGroupOf(hipdata: string): { code: string; name: string } {
  return PTTYPE_GROUPS.find((g) => g.hipdata.includes(hipdata)) ?? OTHER_PTTYPE_GROUP;
}

import type { WaitSegment } from "./types";

/** Statistics over waiting minutes (pure). Used by the OPD board, the daily API and the history page. */

export function median(sorted: readonly number[]): number | null {
  const n = sorted.length;
  if (n === 0) return null;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

/** Nearest-rank percentile of a sorted array (same as the worker). */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
}

export function mean(values: readonly number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

export const roundOrNull = (x: number | null): number | null => (x === null ? null : Math.round(x));

/** Merge several sorted arrays into one sorted array. */
export function mergeSorted(lists: readonly (readonly number[])[]): number[] {
  return lists.flat().sort((a, b) => a - b);
}

/** Segment statistics over sorted minutes; `round` = rounding of avg / median / p90. */
export function segment(
  sorted: readonly number[],
  excluded: number,
  base: number,
  round: (x: number | null) => number | null = roundOrNull,
): WaitSegment {
  return {
    avgMinutes: round(mean(sorted)),
    medianMinutes: round(median(sorted)),
    p90Minutes: round(percentile(sorted, 0.9)),
    n: sorted.length,
    excluded,
    base,
  };
}

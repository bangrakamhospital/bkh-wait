import type { ProvinceRow, ProvincialPeriodKey } from "./province-types";

/** Older than this, the part says it was not updated (the worker runs every 5 min). */
export const TODAY_STD_STALE_MS = 30 * 60 * 1000;

/**
 * "ค่าเฉลี่ยวันนี้ (คนที่จบแล้ว)" of /opd (public): today's provisional
 * figures of the standard query (db/023), with the cells and suppression of
 * the แบบจังหวัด tab (buildProvinceRows). Aggregates only: no HN / VN.
 * Definitions: docs/opd-history.md "ค่าเฉลี่ยวันนี้".
 */
export interface OpdTodayStd {
  /** The day (YYYY-MM-DD, Asia/Bangkok). */
  date: string;
  /** When the worker read HOSxP (ISO). */
  computedAt: string;
  /** computedAt is older than TODAY_STD_STALE_MS when read (the worker stopped or backs off). */
  stale: boolean;
  /** Visits of the departments counted (the province's visits so far) and of them closed (ovstost '99'). */
  included: number;
  closed: number;
  byShift: Record<ProvincialPeriodKey, { total: ProvinceRow; rows: ProvinceRow[]; negatives: number; values: number }>;
}

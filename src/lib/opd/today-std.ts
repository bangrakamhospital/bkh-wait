import "server-only";

import { isWaitDbConfigured, withPgTransaction } from "@/lib/db/pg";

import { buildProvinceRows } from "./province-stats";
import { loadStdNames, loadStdTodayDay, loadStdTodayRows } from "./std-read";
import { TODAY_STD_STALE_MS, type OpdTodayStd } from "./today-std-types";

/**
 * Today's provisional standard-query figures for /opd (db/023, written by
 * the OPD worker every run): the same SUMS (std-read.ts) and suppression
 * (buildProvinceRows) as the แบบจังหวัด tab and /opd/history, so a closed
 * day's final figures differ only by the visits closed later. null = no
 * figures for today yet (db/023 not applied, or the worker has not written
 * today). Cached for TTL_MS per worker run (computed_at).
 */

const TTL_MS = 15_000;
const store = globalThis as unknown as { __waitOpdTodayStd?: { at: number; value: Promise<OpdTodayStd | null> } };

async function compute(): Promise<OpdTodayStd | null> {
  return withPgTransaction(async (tx) => {
    const day = await loadStdTodayDay(tx);
    if (!day) return null;
    const rows = await loadStdTodayRows(tx, day.visit_date);
    const names = await loadStdNames(tx);
    return {
      date: day.visit_date,
      computedAt: day.computed_at,
      stale: Date.now() - new Date(day.computed_at).getTime() > TODAY_STD_STALE_MS,
      included: day.included,
      closed: day.closed,
      byShift: buildProvinceRows(rows, names),
    };
  });
}

/** Throws on a database error (the page shows the board without this part). */
export async function getOpdTodayStd(): Promise<OpdTodayStd | null> {
  if (!isWaitDbConfigured()) return null;
  const now = Date.now();
  const hit = store.__waitOpdTodayStd;
  if (hit && now - hit.at < TTL_MS) return hit.value;
  const value = compute();
  store.__waitOpdTodayStd = { at: now, value };
  value.catch(() => {
    if (store.__waitOpdTodayStd?.value === value) store.__waitOpdTodayStd = undefined;
  });
  return value;
}

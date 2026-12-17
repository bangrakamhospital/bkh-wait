import "server-only";

import { isWaitDbConfigured, withPgTransaction } from "@/lib/db/pg";

import { buildBottleneck, type BottleneckHourRow, type BottleneckStageRow } from "./bottleneck-stats";
import { BOTTLENECK_STALE_MS, type OpdBottleneck } from "./bottleneck-types";
import { loadStdNames } from "./std-read";

/**
 * The bottleneck of today for /opd (db/024, written by the OPD worker every
 * run). null = nothing for today yet (db/024 not applied, or the worker has
 * not written today). Read-only, constant SQL. Cached for TTL_MS (the
 * worker writes every 5 min).
 */

const TTL_MS = 15_000;
const store = globalThis as unknown as { __waitOpdBottleneck?: { at: number; value: Promise<OpdBottleneck | null> } };

interface DayRow {
  visit_date: string;
  now_at: string;
  computed_at: string;
  visits: number;
  joined: number;
}

/** numeric columns come back as strings: parse them (null stays null). */
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

async function compute(): Promise<OpdBottleneck | null> {
  return withPgTransaction(async (tx) => {
    const [ok] = await tx.query<{ ok: boolean }>("SELECT to_regclass('wait.opd_bottleneck_day') IS NOT NULL AS ok");
    if (!ok?.ok) return null;
    const [day] = await tx.query<DayRow>(
      `SELECT to_char(visit_date, 'YYYY-MM-DD') AS visit_date, now_at, computed_at, visits, joined
         FROM opd_bottleneck_day
        WHERE visit_date = (now() AT TIME ZONE 'Asia/Bangkok')::date`,
    );
    if (!day) return null;
    const stages = await tx.query<BottleneckStageRow>(
      `SELECT dep_code, stage, target_min, wip, wip_over, wip_age_p50, wip_age_p90, wip_age_max, wip_1h_ago,
              in_1h, out_1h, done_n, done_sec::float8 AS done_sec, done_neg, done_p50::float8 AS done_p50,
              done_p90::float8 AS done_p90, done_over, done_1h_n, done_1h_p50::float8 AS done_1h_p50
         FROM opd_bottleneck_stage
        WHERE visit_date = $1::date`,
      [day.visit_date],
    );
    const hours = await tx.query<BottleneckHourRow>(
      `SELECT stage, hour, in_n, out_n, wip_end, done_n, done_sec::float8 AS done_sec,
              done_p50::float8 AS done_p50, done_over
         FROM opd_bottleneck_hourly
        WHERE visit_date = $1::date`,
      [day.visit_date],
    );
    const names = await loadStdNames(tx);
    const computedAt = new Date(day.computed_at).toISOString();
    return buildBottleneck(
      { ...day, now_at: new Date(day.now_at).toISOString(), computed_at: computedAt },
      stages.map((r) => ({
        ...r,
        done_sec: Number(r.done_sec),
        done_p50: num(r.done_p50),
        done_p90: num(r.done_p90),
        done_1h_p50: num(r.done_1h_p50),
      })),
      hours.map((r) => ({ ...r, done_sec: Number(r.done_sec), done_p50: num(r.done_p50) })),
      names,
      Date.now() - new Date(computedAt).getTime() > BOTTLENECK_STALE_MS,
    );
  });
}

/** Throws on a database error (the page shows the board without this part). */
export async function getOpdBottleneck(): Promise<OpdBottleneck | null> {
  if (!isWaitDbConfigured()) return null;
  const now = Date.now();
  const hit = store.__waitOpdBottleneck;
  if (hit && now - hit.at < TTL_MS) return hit.value;
  const value = compute();
  store.__waitOpdBottleneck = { at: now, value };
  value.catch(() => {
    if (store.__waitOpdBottleneck?.value === value) store.__waitOpdBottleneck = undefined;
  });
  return value;
}

// PostgreSQL connection of the sync workers (scripts/sync-hosxp.mjs,
// scripts/sync-opd.mjs): role bkh_wait_sync via WAIT_SYNC_DATABASE_URL
// (.env.sync). Errors carry a short code only, never the URL or password.

import pg from "pg";

import { errCode, SyncError } from "./hosxp.mjs";

const PG_OPTIONS =
  "-c search_path=wait -c TimeZone=Asia/Bangkok -c statement_timeout=30000 " +
  "-c lock_timeout=10000 -c idle_in_transaction_session_timeout=60000";

export function pgCode(err) {
  if (err instanceof SyncError) return err.code;
  return `PG_${errCode(err)}`;
}

// ---------------------------------------------------------------------------
// HOSxP guard (db/015 wait.his_guard): no retry storms on the live HOSxP.
// A job may read HOSxP only after it took the guard (autocommit, before
// HOSxP is opened). Taking it sets not_before = now + lease, so another
// run, also one of a process that was killed, waits until the lease ends.
// releaseGuard: done, the next run may start. backOffGuard: HOSxP was slow
// or our query was stopped; wait base, 2 x base, 4 x base ... (at most max)
// minutes before the next try: runs 15 / 30 / 60, route refreshes 60 /
// 120 / 240 / 360.
// ---------------------------------------------------------------------------

/** -> { ok: true } or { ok: false, failures } (the guard is held or backing off). */
export async function tryGuard(client, job, leaseMinutes) {
  const res = await client.query(
    `INSERT INTO his_guard (job, not_before, failures, updated_at)
     VALUES ($1, now() + $2::int * interval '1 minute', 0, now())
     ON CONFLICT (job) DO UPDATE SET not_before = EXCLUDED.not_before, updated_at = now()
       WHERE his_guard.not_before <= now()
     RETURNING failures`,
    [job, leaseMinutes],
  );
  if (res.rows.length > 0) return { ok: true };
  const held = await client.query("SELECT failures FROM his_guard WHERE job = $1", [job]);
  return { ok: false, failures: held.rows[0]?.failures ?? 0 };
}

export async function releaseGuard(client, job) {
  await client.query("UPDATE his_guard SET not_before = now(), failures = 0, updated_at = now() WHERE job = $1", [job]);
}

/** A long run that holds the guard: its lease ends `leaseMinutes` from now (never earlier than before). */
export async function extendGuard(client, job, leaseMinutes) {
  await client.query(
    `UPDATE his_guard SET not_before = greatest(not_before, now() + $2::int * interval '1 minute'), updated_at = now()
      WHERE job = $1`,
    [job, leaseMinutes],
  );
}

/** Minutes until the next try after `failures` heavy failures in a row (1, 2, 3, ...). */
export const backOffMinutes = (failures, base = 15, max = 60) => Math.min(max, base * 2 ** Math.max(0, failures - 1));

export async function backOffGuard(client, job, base = 15, max = 60) {
  await client.query(
    `UPDATE his_guard SET failures = failures + 1,
            not_before = now() + least($3::int, $2::int * power(2, least(failures, 20))) * interval '1 minute',
            updated_at = now()
      WHERE job = $1`,
    [job, base, max],
  );
}

/**
 * Merge rules of db/014 (opd_clinic_config.merge_into) -> [{ from, to, toHidden }]
 * (toHidden: the target is visible = false). Throws PG_42703 without db/014. Read-only.
 */
export async function readMergeRules(client) {
  const res = await client.query(
    `SELECT c.clinic_code, c.merge_into, coalesce(NOT t.visible, false) AS to_hidden
       FROM opd_clinic_config c
       LEFT JOIN opd_clinic_config t ON t.clinic_code = c.merge_into
      WHERE c.merge_into IS NOT NULL
      ORDER BY c.clinic_code`,
  );
  return res.rows.map((r) => ({ from: r.clinic_code, to: r.merge_into, toHidden: r.to_hidden === true }));
}

export async function openPg(applicationName = "bkh-wait-sync") {
  const url = process.env.WAIT_SYNC_DATABASE_URL?.trim();
  if (!url) throw new SyncError("PG_NOT_CONFIGURED", "WAIT_SYNC_DATABASE_URL is not set");
  const client = new pg.Client({
    connectionString: url,
    application_name: applicationName,
    connectionTimeoutMillis: 10_000,
    options: PG_OPTIONS,
  });
  // pg types: keep DATE as text
  client.setTypeParser(pg.types.builtins.DATE, (v) => v);
  try {
    await client.connect();
  } catch (err) {
    throw new SyncError(`PG_${errCode(err)}`, "PostgreSQL connection failed");
  }
  client.on("error", () => {});
  return client;
}

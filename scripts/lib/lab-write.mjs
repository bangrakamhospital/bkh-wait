// PostgreSQL writes of the lab dashboard (db/026), used ONLY by
// scripts/sync-lab.mjs and scripts/backfill-lab.mjs (role bkh_wait_sync).
// writeLabDay replaces ONE day: its lab_day row (DELETE cascades to every
// lab_day_* row of the day) and the rows of aggregateLabDay()
// (scripts/lib/hosxp-lab.mjs), plus the names of the codes (lab_label).
// It must run in a transaction that holds LAB_LOCK_KEY (withLabLock), so the
// worker and a backfill never write the same day at the same time.

import { SyncError } from "./hosxp.mjs";

/** pg_advisory_xact_lock of the lab writes (beds ...085, OPD ...086, migrate ...084). */
export const LAB_LOCK_KEY = 72_517_087;

/** A day is recomputed by the worker until it was computed this many days after it (late reports, charges). */
export const LAB_SETTLE_DAYS = 3;

/** Whether db/026 is applied (nothing is read or written before). */
export async function hasLabTables(client) {
  const res = await client.query("SELECT to_regclass('wait.lab_day') IS NOT NULL AS ok");
  return res.rows[0]?.ok === true;
}

/**
 * Days of from..to (inclusive, oldest first) that the worker should compute:
 * no lab_day row yet, or computed before the day was LAB_SETTLE_DAYS days old
 * (computed_at < day + LAB_SETTLE_DAYS, Asia/Bangkok midnight). redo: every
 * day of the range. Read-only.
 */
export async function labDaysToCompute(client, from, to, { redo = false, settle = true } = {}) {
  const res = await client.query(
    `SELECT d::date::text AS d
       FROM generate_series($1::date, $2::date, interval '1 day') AS d
       LEFT JOIN lab_day l ON l.day = d::date
      WHERE $3::boolean
         OR l.day IS NULL
         OR ($4::boolean AND l.computed_at < ((d::date + $5::int)::timestamp AT TIME ZONE 'Asia/Bangkok'))
      ORDER BY 1`,
    [from, to, redo, settle, LAB_SETTLE_DAYS],
  );
  return res.rows.map((r) => r.d);
}

/** Checks of one day's aggregates before anything is written (a bug must never store wrong figures). */
export function labDayProblem(agg) {
  if (!Array.isArray(agg?.recvHours) || agg.recvHours.length !== 24) return "recv_hours";
  for (const t of agg.tat) {
    const sum = t.hist.reduce((n, [, c]) => n + c, 0);
    if (sum !== t.n) return `tat ${t.dept} ${t.group}: histogram ${sum} <> n ${t.n}`;
  }
  return null;
}

const ints = (rows, k) => rows.map((r) => r[k]);

/**
 * Replaces the figures of `day` (aggregateLabDay of that day's HOSxP rows)
 * and upserts the labels (fetchLabLabels: Map kind -> Map code -> name; null
 * = keep the stored names). source 'sync' | 'backfill'. Must run inside a
 * transaction that holds LAB_LOCK_KEY.
 */
export async function writeLabDay(client, day, agg, labels, source) {
  const problem = labDayProblem(agg);
  if (problem) throw new Error(`writeLabDay: ${problem}`);
  if (labels) await writeLabLabels(client, labels);
  await client.query("DELETE FROM lab_day WHERE day = $1::date", [day]);
  await client.query(
    "INSERT INTO lab_day (day, heads_read, recv_hours, computed_at, source) VALUES ($1::date, $2, $3::int[], now(), $4)",
    [day, agg.headsRead, agg.recvHours, source],
  );
  if (agg.volume.length) {
    const v = agg.volume;
    await client.query(
      `INSERT INTO lab_day_volume (day, dept, form_id, orders, items, received, confirmed)
       SELECT $1::date, x.* FROM unnest($2::text[], $3::int[], $4::int[], $5::int[], $6::int[], $7::int[])
              AS x(dept, form_id, orders, items, received, confirmed)`,
      [day, ints(v, "dept"), ints(v, "formId"), ints(v, "orders"), ints(v, "items"), ints(v, "received"), ints(v, "confirmed")],
    );
  }
  // one INSERT per row: the histograms are arrays of different lengths
  for (const t of agg.tat) {
    await client.query(
      `INSERT INTO lab_day_tat (day, dept, test_group, eligible, n, clamped, dropped, minutes, counts)
       VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8::int[], $9::int[])`,
      [day, t.dept, t.group, t.eligible, t.n, t.clamped, t.dropped, t.hist.map((h) => h[0]), t.hist.map((h) => h[1])],
    );
  }
  if (agg.items.length) {
    const r = agg.items;
    await client.query(
      `INSERT INTO lab_day_item (day, dept, item_code, items, resulted, abnormal, critical)
       SELECT $1::date, x.* FROM unnest($2::text[], $3::int[], $4::int[], $5::int[], $6::int[], $7::int[])
              AS x(dept, item_code, items, resulted, abnormal, critical)`,
      [day, ints(r, "dept"), ints(r, "item"), ints(r, "items"), ints(r, "resulted"), ints(r, "abnormal"), ints(r, "critical")],
    );
  }
  if (agg.aborts.length) {
    await client.query(
      `INSERT INTO lab_day_abort (day, abort_type, orders)
       SELECT $1::date, x.* FROM unnest($2::int[], $3::int[]) AS x(abort_type, orders)`,
      [day, ints(agg.aborts, "type"), ints(agg.aborts, "orders")],
    );
  }
  if (agg.reasons.length) {
    await client.query(
      `INSERT INTO lab_day_reason (day, reason_type, orders, items)
       SELECT $1::date, x.* FROM unnest($2::int[], $3::int[], $4::int[]) AS x(reason_type, orders, items)`,
      [day, ints(agg.reasons, "type"), ints(agg.reasons, "orders"), ints(agg.reasons, "items")],
    );
  }
  if (agg.income.length) {
    const r = agg.income;
    await client.query(
      `INSERT INTO lab_day_income (day, ipd, hipdata, items, amount)
       SELECT $1::date, x.* FROM unnest($2::boolean[], $3::text[], $4::int[], $5::numeric[]) AS x(ipd, hipdata, items, amount)`,
      [day, ints(r, "ipd"), ints(r, "hipdata"), ints(r, "items"), ints(r, "amount")],
    );
  }
}

/** Upserts the names (changed ones only). */
export async function writeLabLabels(client, labels) {
  const kinds = [];
  const codes = [];
  const names = [];
  for (const [kind, map] of labels) {
    for (const [code, name] of map) {
      kinds.push(kind);
      codes.push(code);
      names.push(name);
    }
  }
  if (kinds.length === 0) return;
  await client.query(
    `INSERT INTO lab_label (kind, code, name, updated_at)
     SELECT x.kind, x.code, x.name, now() FROM unnest($1::text[], $2::int[], $3::text[]) AS x(kind, code, name)
     ON CONFLICT (kind, code) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
       WHERE lab_label.name IS DISTINCT FROM EXCLUDED.name`,
    [kinds, codes, names],
  );
}

/**
 * fn(client) inside one short transaction that holds LAB_LOCK_KEY (only
 * tried: tries x retryMs). -> fn's result; throws SyncError LOCK_BUSY.
 */
export async function withLabLock(client, fn, { tries = 6, retryMs = 5_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let attempt = 1; ; attempt++) {
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL statement_timeout = '20s'");
      await client.query("SET LOCAL lock_timeout = '5s'");
      const lock = await client.query("SELECT pg_try_advisory_xact_lock($1) AS ok", [LAB_LOCK_KEY]);
      if (lock.rows[0]?.ok) {
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      }
      await client.query("ROLLBACK");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    }
    if (attempt >= tries) throw new SyncError("LOCK_BUSY", "lab write lock busy");
    await sleep(retryMs);
  }
}

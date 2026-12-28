#!/usr/bin/env node
// HOSxP -> PostgreSQL sync of the lab dashboard (/lab, db/026): daily
// aggregates of the days BEFORE today (scripts/lib/hosxp-lab.mjs header). A
// separate job from the OPD worker: a failure here never touches the OPD or
// bed figures (own guard "lab", own advisory lock).
//
//   node --env-file=/var/www/wait/.env.sync scripts/sync-lab.mjs     (cron, hourly)
//   node --env-file=.env.sync scripts/sync-lab.mjs --dry-run [--date=YYYY-MM-DD]
//
// Env (.env.sync, as the other workers): HIS_* (SELECT-only HOSxP account)
// and WAIT_SYNC_DATABASE_URL (role bkh_wait_sync).
//
// One run:
//   1. PostgreSQL: without db/026 nothing is done (exit 0). The days of the
//      last CATCHUP_DAYS days before today that have no lab_day row, or that
//      were computed before they were LAB_SETTLE_DAYS days old (results
//      confirmed and charges posted later), oldest first, at most
//      DAYS_PER_RUN. None: exit 0 without touching HOSxP.
//   2. Guard "lab" (db/015 his_guard, scripts/lib/pg-sync.mjs): HOSxP is read
//      only after the guard was taken (lease LEASE_MINUTES). Held by another
//      run or backing off: "skipped", exit 0.
//   3. HOSxP (statement limit STATEMENT_SECONDS on the server, HOSxP time per
//      run BUDGET_MS): the names of the codes, then per day the EXPLAIN check
//      of all its statements (plan-check.mjs LAB_*_PLAN; a refused plan stops
//      the run), the statements themselves, and the day is written at once in
//      its own transaction (writeLabDay under LAB_LOCK_KEY). Circuit breaker:
//      a day whose reads took more than DAY_LIMIT_MS stops the run (not
//      written).
//   4. Failure: exit 1 with a short code only. After a heavy failure
//      (statement timeout, killed query, lost connection, budget, circuit
//      breaker) the guard backs off 60, 120, 240, then 360 min; otherwise it
//      is released. Days already written stay.
//
// --dry-run: no PostgreSQL at all; reads ONE day (--date, default yesterday
//   on the HOSxP clock) with the same checks and prints the hospital totals
//   and the read time (no figure per item, no identifier).
// Older days: scripts/backfill-lab.mjs (outside office hours).
// Logs aggregates only (hospital totals per day).

import { errCode, fetchClock, openHis, SyncError } from "./lib/hosxp.mjs";
import { addDays } from "./lib/hosxp-opd.mjs";
import { aggregateLabDay, checkLabPlans, fetchLabDay, fetchLabLabels, labDayText, labDayTotals } from "./lib/hosxp-lab.mjs";
import { hasLabTables, labDaysToCompute, withLabLock, writeLabDay } from "./lib/lab-write.mjs";
import { backOffGuard, openPg, pgCode, releaseGuard, tryGuard } from "./lib/pg-sync.mjs";

const CATCHUP_DAYS = 10;
const DAYS_PER_RUN = 3;
const LEASE_MINUTES = 15;
const STATEMENT_SECONDS = 10;
const BUDGET_MS = 60_000;
const DAY_LIMIT_MS = 5_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log("usage: node --env-file=.env.sync scripts/sync-lab.mjs [--dry-run [--date=YYYY-MM-DD]]");
  process.exit(0);
}
const known = (a) => a === "--dry-run" || a.startsWith("--date=");
if (!argv.every(known)) {
  console.error("unknown argument; usage: scripts/sync-lab.mjs [--dry-run [--date=YYYY-MM-DD]]");
  process.exit(2);
}
const dryRun = argv.includes("--dry-run");
const dateArg = argv.find((a) => a.startsWith("--date="))?.slice(7) ?? null;
if (dateArg !== null && (!DATE_RE.test(dateArg) || !dryRun)) {
  console.error("--date=YYYY-MM-DD is only valid with --dry-run");
  process.exit(2);
}

const ts = () => new Date().toISOString();
const codeOf = (err, stage) =>
  err instanceof SyncError ? err.code : stage === "his" ? `HIS_${errCode(err)}` : pgCode(err);

/** Reads one day (plans checked first). -> { agg, readMs } */
async function readDay(his, day) {
  await checkLabPlans(his, day);
  const t0 = performance.now();
  const raw = await fetchLabDay(his, day);
  return { agg: aggregateLabDay(raw), readMs: Math.round(performance.now() - t0) };
}

async function dry() {
  let his = null;
  try {
    his = await openHis({ statementSeconds: STATEMENT_SECONDS, budgetMs: BUDGET_MS });
    const clock = await fetchClock(his);
    const day = dateArg ?? addDays(clock.today, -1);
    const { agg, readMs } = await readDay(his, day);
    const labels = await fetchLabLabels(his);
    const out = {
      day,
      readMs,
      dayLimitMs: DAY_LIMIT_MS,
      ...labDayTotals(agg),
      tatRows: agg.tat.length,
      itemRows: agg.items.length,
      labels: Object.fromEntries([...labels].map(([k, m]) => [k, m.size])),
    };
    console.log(JSON.stringify(out, null, 2));
    return 0;
  } catch (err) {
    console.error(`${ts()} lab sync dry run FAILED: ${codeOf(err, "his")}`);
    return 1;
  } finally {
    if (his) await his.close();
  }
}

async function main() {
  const startedAt = Date.now();
  let client = null;
  let his = null;
  let stage = "pg";
  let guard = false;
  let heavy = false;
  const done = [];
  try {
    client = await openPg("bkh-wait-sync-lab");
    if (!(await hasLabTables(client))) {
      console.log(`${ts()} lab sync skipped: migration 026 (lab) is not applied`);
      return 0;
    }
    const today = (await client.query("SELECT current_date::text AS d")).rows[0].d;
    const days = (await labDaysToCompute(client, addDays(today, -CATCHUP_DAYS), addDays(today, -1))).slice(0, DAYS_PER_RUN);
    if (days.length === 0) return 0;
    const g = await tryGuard(client, "lab", LEASE_MINUTES);
    if (!g.ok) {
      console.log(`${ts()} lab sync skipped: ${g.failures > 0 ? `HOSxP back-off after ${g.failures} slow or stopped run(s)` : "another run holds the guard"}`);
      return 0;
    }
    guard = true;
    stage = "his";
    his = await openHis({ statementSeconds: STATEMENT_SECONDS, budgetMs: BUDGET_MS });
    const clock = await fetchClock(his);
    let labels = await fetchLabLabels(his);
    for (const day of days.filter((d) => d < clock.today)) {
      stage = "his";
      const { agg, readMs } = await readDay(his, day);
      if (readMs > DAY_LIMIT_MS) {
        heavy = true;
        throw new SyncError("HIS_DAY_SLOW", `the read of ${day} took ${readMs} ms (limit ${DAY_LIMIT_MS} ms)`);
      }
      stage = "pg";
      await withLabLock(client, (c) => writeLabDay(c, day, agg, labels, "sync"));
      labels = null; // the names are written once per run
      done.push(day);
      console.log(`${ts()} lab day ${day} written: ${labDayText(agg)}; read=${readMs} ms`);
    }
    console.log(`${ts()} lab sync ok: ${done.length} day(s)${done.length ? ` ${done.join(" ")}` : ""}, ${Date.now() - startedAt} ms`);
    return 0;
  } catch (err) {
    heavy = heavy || (err instanceof SyncError && Boolean(err.heavy));
    console.error(
      `${ts()} lab sync FAILED: ${codeOf(err, stage)}${done.length ? ` (written before: ${done.join(" ")})` : ""}`,
    );
    return 1;
  } finally {
    if (his) await his.close();
    if (client) {
      // the lease ends on its own if this fails
      if (guard) await (heavy ? backOffGuard(client, "lab", 60, 360) : releaseGuard(client, "lab")).catch(() => {});
      await client.end().catch(() => {});
    }
  }
}

process.exitCode = dryRun ? await dry() : await main();

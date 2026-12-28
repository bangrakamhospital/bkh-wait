#!/usr/bin/env node
// Historical backfill of the lab dashboard (db/026 wait.lab_day*) from HOSxP.
// Run by hand, outside office hours.
//
//   node --env-file=.env.sync scripts/backfill-lab.mjs --from=YYYY-MM-DD --to=YYYY-MM-DD
//        [--dry-run] [--allow-office-hours] [--max-days=N] [--redo]
//
// Days: every day of --from..--to (before today) without a lab_day row;
// --redo: every day of the range (replaced, e.g. after a definition changed).
// Per day the same reads as scripts/sync-lab.mjs (scripts/lib/hosxp-lab.mjs):
// EXPLAIN check of every statement, the statements (one day each), then the
// day is written in its own short transaction under the lab lock
// (writeLabDay, scripts/lib/lab-write.mjs). Nothing else is touched.
//
// HOSxP is the live hospital server. A run of more than DEFAULT_MAX_DAYS days
// (--max-days, up to MAX_DAYS), dry runs included, needs the hospital's
// approval for that range (README "OPD history backfill" applies the same way).
//
// Safety (as backfill-opd.mjs --province-std-only):
// - Refuses Mon-Fri 07:00-17:00 Asia/Bangkok (--allow-office-hours to
//   override), and re-checks before each day: stops cleanly, run the same
//   command again later to continue.
// - Server-side statement limit STATEMENT_SECONDS; preflight: EXPLAIN of
//   every statement of every day to be read, nothing is read when one plan is
//   refused; the plans are checked again before each day.
// - Circuit breaker: the run stops before writing when the reads of a day
//   took more than DAY_LIMIT_MS (HOSxP busy).
// - A real run (not --dry-run) holds the lab worker's guard "lab" (db/015 /
//   db/026) for the whole run, renewed before each day: it does not start
//   while the worker reads HOSxP or backs off; after a heavy failure the
//   guard backs off like the worker's.
// - --dry-run reads PostgreSQL only for the list of days (read-only) and
//   writes nothing.
// - Logs hospital totals per day only; errors as short codes.

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { errCode, fetchClock, openHis, SyncError } from "./lib/hosxp.mjs";
import { aggregateLabDay, checkLabPlans, fetchLabDay, fetchLabLabels, labDayText } from "./lib/hosxp-lab.mjs";
import { hasLabTables, labDaysToCompute, withLabLock, writeLabDay } from "./lib/lab-write.mjs";
import { isOfficeHours, MIN_DATE } from "./backfill-opd.mjs";
import { backOffGuard, extendGuard, openPg, pgCode, releaseGuard, tryGuard } from "./lib/pg-sync.mjs";

export const MAX_DAYS = 366;
export const DEFAULT_MAX_DAYS = 31;
export const STATEMENT_SECONDS = 10;
export const DAY_LIMIT_MS = 5_000;
export const PAUSE_MS = 500;
export const LEASE_MINUTES = 15;
const USAGE =
  "usage: node --env-file=.env.sync scripts/backfill-lab.mjs --from=YYYY-MM-DD --to=YYYY-MM-DD [--dry-run] [--allow-office-hours] [--max-days=N] [--redo]";

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

/** Bad arguments or a refused start: exit code 2. */
export class UsageError extends Error {}

/** -> { from, to, dryRun, allowOfficeHours, maxDays, redo }; throws UsageError. */
export function parseArgs(argv) {
  const seen = new Set();
  const out = { from: null, to: null, dryRun: false, allowOfficeHours: false, maxDays: DEFAULT_MAX_DAYS, redo: false };
  for (const a of argv) {
    const key = a.split("=", 1)[0];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--allow-office-hours") out.allowOfficeHours = true;
    else if (a === "--redo") out.redo = true;
    else if (a.startsWith("--from=")) out.from = a.slice(7);
    else if (a.startsWith("--to=")) out.to = a.slice(5);
    else if (a.startsWith("--max-days=")) {
      const n = a.slice(11);
      if (!/^[1-9]\d{0,2}$/.test(n) || Number(n) > MAX_DAYS) throw new UsageError(`--max-days must be 1-${MAX_DAYS}`);
      out.maxDays = Number(n);
    } else throw new UsageError("unknown argument");
    if (seen.has(key)) throw new UsageError(`${key} given more than once`);
    seen.add(key);
  }
  if (!out.from || !out.to) throw new UsageError("--from and --to are required");
  if (!isRealDate(out.from) || !isRealDate(out.to)) throw new UsageError("--from / --to must be real dates (YYYY-MM-DD)");
  if (out.from > out.to) throw new UsageError("--from must not be after --to");
  if (out.from < MIN_DATE) throw new UsageError(`--from must be ${MIN_DATE} or later`);
  if (daysBetween(out.from, out.to) + 1 > out.maxDays) {
    throw new UsageError(`at most ${out.maxDays} days per run; --max-days=N (up to ${MAX_DAYS}) only with the hospital's approval for that range`);
  }
  return out;
}

const defaultDeps = {
  openPg: () => openPg("bkh-wait-backfill-lab"),
  openHis: () => openHis({ statementSeconds: STATEMENT_SECONDS, budgetMs: 30 * 60_000 }),
  now: () => Date.now(),
  clock: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (s) => console.log(s),
  logError: (s) => console.error(s),
};

async function withPg(deps, fn) {
  const client = await deps.openPg();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * The whole run; every side effect goes through `deps` (tests inject fakes).
 * -> exit code: 0 finished or stopped cleanly, 1 error, 2 refused.
 */
export async function run(argv, overrides = {}) {
  const deps = { ...defaultDeps, ...overrides };
  const stamp = () => new Date(deps.now()).toISOString();
  let opts = null;
  let his = null;
  let stage = "args";
  let at = null;
  let guard = false;
  let heavy = false;
  let written = 0;
  let slowest = 0;
  try {
    opts = parseArgs(argv);
    const officeNow = () => !opts.allowOfficeHours && isOfficeHours(deps.now());
    if (officeNow()) throw new UsageError("refused: Mon-Fri 07:00-17:00 (Asia/Bangkok) needs --allow-office-hours");

    stage = "pg";
    const { today, days } = await withPg(deps, async (client) => {
      if (!(await hasLabTables(client))) throw new UsageError("refused: migration 026 (lab) is not applied");
      const d = (await client.query("SELECT current_date::text AS d")).rows[0].d;
      return { today: d, days: await labDaysToCompute(client, opts.from, opts.to, { redo: opts.redo, settle: false }) };
    });
    if (opts.to >= today) throw new UsageError("--to must be before today (PostgreSQL clock)");
    const existing = daysBetween(opts.from, opts.to) + 1 - days.length;
    deps.log(`lab ${opts.from}..${opts.to}: to read ${days.length} day(s); existing ${existing}${opts.redo ? " (--redo)" : ""}`);
    if (days.length === 0) {
      deps.log(`${stamp()} backfill lab ${opts.dryRun ? "dry run " : ""}ok: nothing to do`);
      return 0;
    }

    if (!opts.dryRun) {
      const g = await withPg(deps, (client) => tryGuard(client, "lab", LEASE_MINUTES));
      if (!g.ok) {
        deps.logError(
          `${stamp()} backfill lab skipped: ${g.failures > 0 ? `HOSxP back-off after ${g.failures} slow or stopped run(s)` : "the lab worker holds the HOSxP guard"}; nothing was read or written`,
        );
        return 1;
      }
      guard = true;
    }

    stage = "his";
    his = await deps.openHis();
    const clock = await fetchClock(his);
    if (opts.to >= clock.today) throw new UsageError("--to must be before today (HOSxP clock)");
    const refused = [];
    for (const day of days) {
      try {
        await checkLabPlans(his, day);
      } catch (err) {
        if (!(err instanceof SyncError) || !err.code.startsWith("HIS_PLAN_")) throw err;
        refused.push(`${day} ${err.code}`);
      }
    }
    for (const r of refused) deps.log(`preflight REFUSED ${r}`);
    if (refused.length > 0) {
      deps.logError(`${stamp()} backfill STOPPED: preflight refused ${refused.length} query plan(s); nothing was read or written`);
      return 1;
    }
    deps.log(`preflight ok: ${days.length} day(s)`);
    let labels = await fetchLabLabels(his);

    for (const day of days) {
      if (officeNow()) {
        deps.log(`${stamp()} stopped before ${day}: office hours. Run the same command again later to continue.`);
        deps.log(`summary (lab): ${opts.dryRun ? "would write" : "written"}=${written}`);
        return 0;
      }
      at = day;
      if (guard) {
        stage = "pg";
        await withPg(deps, (client) => extendGuard(client, "lab", LEASE_MINUTES));
      }
      stage = "his";
      await checkLabPlans(his, day);
      const t0 = deps.clock();
      const raw = await fetchLabDay(his, day);
      const readMs = deps.clock() - t0;
      slowest = Math.max(slowest, readMs);
      if (readMs > DAY_LIMIT_MS) {
        heavy = true;
        deps.logError(`${stamp()} backfill STOPPED at ${day}: the read of the day took ${Math.round(readMs)} ms (limit ${DAY_LIMIT_MS} ms); HOSxP may be busy`);
        deps.log(`summary (lab): ${opts.dryRun ? "would write" : "written"}=${written}`);
        return 1;
      }
      stage = "compute";
      const agg = aggregateLabDay(raw);
      if (!opts.dryRun) {
        stage = "pg";
        const names = labels;
        await withPg(deps, (client) => withLabLock(client, (c) => writeLabDay(c, day, agg, names, "backfill"), { sleep: deps.sleep }));
        labels = null;
      }
      written += 1;
      deps.log(`${day} lab ${opts.dryRun ? "would write" : "written"}: ${labDayText(agg)}; read=${Math.round(readMs)} ms`);
      at = null;
      if (day < days.at(-1)) await deps.sleep(PAUSE_MS);
    }
    deps.log(`durations: max day=${Math.round(slowest)} ms (limit ${DAY_LIMIT_MS})`);
    deps.log(`summary (lab): ${opts.dryRun ? "would write" : "written"}=${written}`);
    deps.log(`${stamp()} backfill lab ${opts.dryRun ? "dry run " : ""}ok: ${opts.from}..${opts.to}`);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      deps.logError(`${err.message}\n${USAGE}`);
      return 2;
    }
    heavy = heavy || (err instanceof SyncError && Boolean(err.heavy));
    // codes only: never a message, host or credential
    const code =
      err instanceof SyncError ? err.code
      : stage === "his" ? `HIS_${errCode(err)}`
      : stage === "pg" ? pgCode(err)
      : `INTERNAL_${errCode(err)}`;
    deps.logError(`${stamp()} backfill lab FAILED${at ? ` at ${at}` : ""}: ${code} (written before: ${written})`);
    return 1;
  } finally {
    if (his) await his.close();
    if (guard) {
      // the lease ends on its own if this fails
      await withPg(deps, (client) => (heavy ? backOffGuard(client, "lab", 60, 360) : releaseGuard(client, "lab"))).catch(() => {});
    }
  }
}

// Run only when started as a script, so tests can import without connecting.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) console.log(USAGE);
  else process.exitCode = await run(argv);
}

#!/usr/bin/env node
// One-time historical backfill of wait.opd_daily / wait.opd_hourly /
// wait.opd_daily_origin from HOSxP (from 2025-10-01). Run by hand, outside
// office hours.
//
//   node --env-file=.env.sync scripts/backfill-opd.mjs --from=YYYY-MM-DD --to=YYYY-MM-DD
//        [--dry-run] [--allow-office-hours]
//
// Env: as scripts/sync-opd.mjs (--dry-run needs HIS_* only and never opens
// PostgreSQL).
//
// Safety:
// - Writes ONLY opd_daily, opd_hourly and opd_daily_origin (writeDay,
//   scripts/lib/opd-write.mjs). No sync_run row: the board and the central
//   API take the newest ok 'opd' run as "last sync", so one from here would
//   hide a stale board.
// - A day with ANY opd_daily row (finalized or open) is never touched: it is
//   checked before the HOSxP read, and again in the write transaction once
//   the sync-opd advisory lock is held.
// - HOSxP is read before the lock is taken. The lock is only tried, never
//   waited for; each day is its own short transaction on its own short
//   connection (role bkh_wait_sync has CONNECTION LIMIT 3), with short
//   timeouts, so the live sync is not held up.
// - Refuses Mon-Fri 07:00-17:00 Asia/Bangkok, and re-checks before each day.
// - An error stops the run (exit 1, short code only). Finished days stay;
//   run the same command again to continue.
// - Logs aggregates only: no HN, VN or clinic-level wait statistics. The
//   line of each day, each month and the whole run includes the service
//   steps (db/011) of all clinics together: n, base (seen), and the average
//   minutes of each step and of the total (pooled over the visits). Of the
//   origins (RESTRICTED, db/012) only the number of rows of each day.
//   offsite = all visits marked as off-site (scripts/lib/hosxp-opd.mjs
//   "Off-site"): part of ovst, but of no other figure.
//
// Clinics and routes of the time: chunks of 7 days counted from 2025-10-01
// (not from --from, so split or resumed runs give the same result; the
// newest chunk ends yesterday). Each uses fetchRoutes() for the 28 days
// that END with the chunk (2025-10-01..07: from 2025-09-10). The clinics of
// a day are that window's clinics plus any clinic with a doctor exam that
// day, so a clinic closed since then is kept. Names are today's
// kskdepartment names: HOSxP keeps no name history.
//
// Not written, listed as CHECK:
//   COUNT_MISMATCH  the visits read differ from COUNT(*) FROM ovst
//   NO_VISITS / NO_CLINIC / NONE_SEEN on a weekday (holiday or bad read)
// On a weekend NO_VISITS / NO_CLINIC are "empty", and NONE_SEEN is written,
// as sync-opd does.
// OFFSITE_ONLY: instead of a weekday CHECK when doctor exams were read but
// all of them are of off-site visits (so the exams were readable; this
// asks for as much as NONE_SEEN does: one exam), or when every visit is
// off-site. Such a day is written with seen = 0, or is "empty" when no
// clinic has a visit. Look at these days in the dry run.

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { errCode, fetchClock, openHis, SyncError } from "./lib/hosxp.mjs";
import {
  addDays,
  addSteps,
  aggregateDay,
  emptySteps,
  fetchDepartmentNames,
  fetchRoutes,
  fetchVisitCount,
  fetchVisits,
  STEP_KEYS,
  stepStats,
} from "./lib/hosxp-opd.mjs";
import { clinicSetOf, dayRows, LOCK_KEY, writeDay } from "./lib/opd-write.mjs";
import { openPg, pgCode } from "./lib/pg-sync.mjs";

export const MIN_DATE = "2025-10-01";
export const MAX_DAYS = 366;
export const CHUNK_DAYS = 7;
export const PAUSE_MS = 500;
export const LOCK_TRIES = 12;
export const LOCK_RETRY_MS = 5_000;
const USAGE =
  "usage: node --env-file=.env.sync scripts/backfill-opd.mjs --from=YYYY-MM-DD --to=YYYY-MM-DD [--dry-run] [--allow-office-hours]";

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

/** Bad arguments or a refused start: exit code 2. */
export class UsageError extends Error {}

/** -> { from, to, dryRun, allowOfficeHours }; throws UsageError. */
export function parseArgs(argv) {
  const seen = new Set();
  const out = { from: null, to: null, dryRun: false, allowOfficeHours: false };
  for (const a of argv) {
    const key = a.split("=", 1)[0];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--allow-office-hours") out.allowOfficeHours = true;
    else if (a.startsWith("--from=")) out.from = a.slice(7);
    else if (a.startsWith("--to=")) out.to = a.slice(5);
    else throw new UsageError("unknown argument");
    if (seen.has(key)) throw new UsageError(`${key} given more than once`);
    seen.add(key);
  }
  if (!out.from || !out.to) throw new UsageError("--from and --to are required");
  if (!isRealDate(out.from) || !isRealDate(out.to)) throw new UsageError("--from / --to must be real dates (YYYY-MM-DD)");
  if (out.from > out.to) throw new UsageError("--from must not be after --to");
  if (out.from < MIN_DATE) throw new UsageError(`--from must be ${MIN_DATE} or later`);
  if (daysBetween(out.from, out.to) + 1 > MAX_DAYS) throw new UsageError(`at most ${MAX_DAYS} days per run`);
  return out;
}

/** Mon-Fri 07:00-16:59 Asia/Bangkok. */
export function isOfficeHours(ms) {
  const t = new Date(ms + 7 * 3_600_000);
  return t.getUTCDay() >= 1 && t.getUTCDay() <= 5 && t.getUTCHours() >= 7 && t.getUTCHours() < 17;
}

const isWeekend = (day) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

/** Last day of the fixed 7-day chunk holding `day`, at most `yesterday`. */
export function chunkEnd(day, yesterday) {
  const end = addDays(day, CHUNK_DAYS - 1 - (daysBetween(MIN_DATE, day) % CHUNK_DAYS));
  return end < yesterday ? end : yesterday;
}

/** visits: all visits read. -> { action: "write" | "empty" | "check", reason }. */
export function judgeDay(day, visits, ovstCount, rows) {
  if (visits.length !== ovstCount) return { action: "check", reason: "COUNT_MISMATCH" };
  const weekend = isWeekend(day);
  if (visits.length === 0) return { action: weekend ? "empty" : "check", reason: "NO_VISITS" };
  const offsiteOnly =
    !weekend &&
    rows.every((r) => r.seen === 0) &&
    (visits.some((v) => v.offsite && v.docDep && !v.er) || visits.every((v) => v.offsite));
  if (offsiteOnly) return { action: rows.length === 0 ? "empty" : "write", reason: "OFFSITE_ONLY" };
  if (rows.length === 0) return { action: weekend ? "empty" : "check", reason: "NO_CLINIC" };
  if (!weekend && rows.every((r) => r.seen === 0)) return { action: "check", reason: "NONE_SEEN" };
  return { action: "write", reason: null };
}

// --- aggregates for the log -------------------------------------------------

const emptySeg = () => ({ n: 0, sum: 0, excluded: 0, base: 0 });
const emptyTotals = () => ({ ovst: 0, offsite: 0, visits: 0, seen: 0, reg: emptySeg(), screen: emptySeg(), rx: emptySeg(), steps: emptySteps() });

/** Hospital-wide totals of one day. */
export function dayTotals(ovst, visits, rows) {
  const t = emptyTotals();
  t.ovst = ovst;
  t.offsite = visits.filter((v) => v.offsite).length;
  const add = (seg, waits, excluded, base) => {
    seg.n += waits.length;
    seg.sum += waits.reduce((a, b) => a + b, 0);
    seg.excluded += excluded;
    seg.base += base;
  };
  for (const r of rows) {
    t.visits += r.visits;
    t.seen += r.seen;
    add(t.reg, r.waits, r.seen - r.waits.length, r.seen);
    add(t.screen, r.e.screenWaits, r.e.screenExcluded, r.seen);
    add(t.rx, r.e.rxWaits, r.e.rxExcluded, r.e.seenWithRx);
    addSteps(t.steps, r.e.steps);
  }
  return t;
}

function addTotals(a, b) {
  for (const k of ["ovst", "offsite", "visits", "seen"]) a[k] += b[k];
  for (const s of ["reg", "screen", "rx"]) for (const k of Object.keys(b[s])) a[s][k] += b[s][k];
  addSteps(a.steps, b.steps);
}

const segText = (name, s) => `${name} n=${s.n} excluded=${s.excluded} base=${s.base} avg=${s.n ? (s.sum / s.n).toFixed(1) : "-"}`;

/** e.g. "steps n=137 base=295 waitScreen=105.2 ... waitRx=109.1 total=296.7" */
function stepsText(t) {
  const s = stepStats(t.steps, t.seen);
  const averages = [...STEP_KEYS, "total"].map((k) => `${k}=${s[k]?.toFixed(1) ?? "-"}`);
  return `steps n=${s.n} base=${s.base} ${averages.join(" ")}`;
}

const totalsText = (t) =>
  `ovst=${t.ovst} offsite=${t.offsite} visits=${t.visits} seen=${t.seen}; ${segText("reg-doctor", t.reg)}; ` +
  `${segText("screen-doctor", t.screen)}; ${segText("doctor-rx", t.rx)}; ${stepsText(t)}`;

// --- PostgreSQL -------------------------------------------------------------

async function withPg(deps, fn) {
  const client = await deps.openPg("bkh-wait-backfill-opd");
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

async function readExisting(client, from, to) {
  const today = (await client.query("SELECT current_date::text AS d")).rows[0].d;
  const days = await client.query(
    "SELECT DISTINCT visit_date::text AS d FROM opd_daily WHERE visit_date BETWEEN $1::date AND $2::date",
    [from, to],
  );
  return { today, days: new Set(days.rows.map((r) => r.d)) };
}

/** One day, one transaction. -> "written" | "exists"; throws LOCK_BUSY after LOCK_TRIES. */
export async function writeClosedDay(client, day, rows, sleep) {
  for (let attempt = 1; ; attempt++) {
    await client.query("BEGIN");
    try {
      // well below the lock_timeout of sync-opd (10 s)
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query("SET LOCAL lock_timeout = '2s'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout = '5s'");
      const lock = await client.query("SELECT pg_try_advisory_xact_lock($1) AS ok", [LOCK_KEY]);
      if (lock.rows[0].ok) {
        const have = await client.query("SELECT 1 FROM opd_daily WHERE visit_date = $1::date LIMIT 1", [day]);
        if (have.rows.length > 0) {
          await client.query("ROLLBACK");
          return "exists";
        }
        await writeDay(client, day, rows, true);
        await client.query("COMMIT");
        return "written";
      }
      await client.query("ROLLBACK");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    }
    if (attempt >= LOCK_TRIES) throw new SyncError("LOCK_BUSY");
    await sleep(LOCK_RETRY_MS);
  }
}

// --- run --------------------------------------------------------------------

const defaultDeps = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  openHis,
  openPg,
  log: (line) => console.log(line),
  logError: (line) => console.error(line),
};

/**
 * The whole run; every side effect goes through `deps` (tests inject fakes).
 * -> exit code: 0 finished or stopped cleanly, 1 error, 2 refused.
 */
export async function run(argv, overrides = {}) {
  const deps = { ...defaultDeps, ...overrides };
  const stamp = () => new Date(deps.now()).toISOString();
  const count = { done: 0, skipped: 0, empty: 0 };
  const checks = [];
  const months = new Map();
  const clinics = new Map(); // code -> { name, seen }
  let his = null;
  let stage = "args";
  let at = null;
  let opts = null;

  const summary = () => {
    const all = { days: 0, ...emptyTotals() };
    for (const [m, t] of months) {
      deps.log(`month ${m}: days=${t.days} ${totalsText(t)}`);
      all.days += t.days;
      addTotals(all, t);
    }
    deps.log(`run: days=${all.days} ${totalsText(all)}`);
    for (const [c, v] of [...clinics].sort((a, b) => a[0].localeCompare(b[0]))) {
      deps.log(`clinic ${c} ${v.name}: seen=${v.seen}`);
    }
    for (const c of checks) deps.log(`CHECK ${c}: not written`);
    deps.log(
      `summary: ${opts.dryRun ? "would write" : "written"}=${count.done} existing=${count.skipped} empty=${count.empty} check=${checks.length}`,
    );
  };

  try {
    opts = parseArgs(argv);
    const officeNow = () => !opts.allowOfficeHours && isOfficeHours(deps.now());
    if (officeNow()) throw new UsageError("refused: Mon-Fri 07:00-17:00 (Asia/Bangkok) needs --allow-office-hours");

    let existing = new Set();
    if (!opts.dryRun) {
      stage = "pg";
      const state = await withPg(deps, (client) => readExisting(client, opts.from, opts.to));
      if (opts.to >= state.today) throw new UsageError("--to must be before today (PostgreSQL clock)");
      existing = state.days;
    }

    stage = "his";
    his = await deps.openHis();
    const clock = await fetchClock(his);
    if (opts.to >= clock.today) throw new UsageError("--to must be before today (HOSxP clock)");
    const yesterday = addDays(clock.today, -1);
    const names = await fetchDepartmentNames(his);

    let window = null; // { end, clinics, route } of the current chunk
    for (let day = opts.from; day <= opts.to; day = addDays(day, 1)) {
      if (existing.has(day)) {
        count.skipped += 1;
        deps.log(`${day} exists: skipped`);
        continue;
      }
      if (officeNow()) {
        summary();
        deps.log(`${stamp()} stopped before ${day}: office hours. Run the same command again later to continue.`);
        return 0;
      }
      at = day;
      stage = "his";
      const end = chunkEnd(day, yesterday);
      if (window?.end !== end) {
        // the date of fetchRoutes is exclusive: 28 days ending WITH `end`
        const r = await fetchRoutes(his, addDays(end, 1));
        if (r.clinics.size === 0) throw new SyncError("ROUTES_EMPTY");
        window = { end, clinics: r.clinics, route: new Map(r.routes.map((x) => [x.fromDep, x.clinicCode])) };
      }
      const visits = await fetchVisits(his, day);
      const ovstCount = await fetchVisitCount(his, day);

      stage = "compute";
      const clinicSet = clinicSetOf(window.clinics, visits);
      const rows = dayRows(aggregateDay(visits, clinicSet, window.route, null), names);
      const verdict = judgeDay(day, visits, ovstCount, rows);
      const totals = dayTotals(ovstCount, visits, rows);
      // what writeOrigins inserts
      const originRows = rows.reduce((n, r) => n + r.origins.filter((o) => o.seen > 0).length, 0);

      let result = verdict.action;
      if (result === "write") {
        result = "would write";
        if (!opts.dryRun) {
          stage = "pg";
          result = await withPg(deps, (client) => writeClosedDay(client, day, rows, deps.sleep));
        }
      }
      if (result === "exists") {
        count.skipped += 1;
        deps.log(`${day} exists: skipped`);
      } else {
        deps.log(`${day} ${result}${verdict.reason ? ` (${verdict.reason})` : ""}: clinics=${rows.length} originRows=${originRows} ${totalsText(totals)}`);
        if (result === "empty") count.empty += 1;
        else if (result === "check") checks.push(`${day} ${verdict.reason} (read=${visits.length} ovst=${ovstCount})`);
        else {
          count.done += 1;
          const month = day.slice(0, 7);
          if (!months.has(month)) months.set(month, { days: 0, ...emptyTotals() });
          const m = months.get(month);
          m.days += 1;
          addTotals(m, totals);
          for (const r of rows) {
            const c = clinics.get(r.clinic) ?? { name: r.name, seen: 0 };
            c.seen += r.seen;
            clinics.set(r.clinic, c);
          }
        }
      }
      at = null;
      if (day < opts.to) await deps.sleep(PAUSE_MS);
    }
    summary();
    deps.log(`${stamp()} backfill ${opts.dryRun ? "dry run " : ""}ok: ${opts.from}..${opts.to}`);
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      deps.logError(`${err.message}\n${USAGE}`);
      return 2;
    }
    // codes only: never a message, host or credential
    const code =
      err instanceof SyncError ? err.code
      : stage === "his" ? `HIS_${errCode(err)}`
      : stage === "pg" ? pgCode(err)
      : `INTERNAL_${errCode(err)}`;
    if (opts) summary();
    deps.logError(`${stamp()} backfill FAILED${at ? ` at ${at}` : ""}: ${code}`);
    return 1;
  } finally {
    if (his) await his.close();
  }
}

// Run only when started as a script, so tests can import without connecting.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) console.log(USAGE);
  else process.exitCode = await run(argv);
}

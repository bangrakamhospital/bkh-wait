#!/usr/bin/env node
// HOSxP -> PostgreSQL sync of the OPD "waiting to see a doctor" board.
// Separate from scripts/sync-hosxp.mjs (beds, every 15 min) because the OPD
// queue changes by the minute: this job runs every 5 min during OPD hours
// (06:00-20:55), reads only today's visits (a few hundred rows, ~50 ms on
// HOSxP), and a failure here never blocks the bed sync (own advisory lock,
// own sync_run rows with job = 'opd').
//
//   node --env-file=/var/www/wait/.env.sync scripts/sync-opd.mjs
//   node --env-file=.env.sync scripts/sync-opd.mjs --dry-run [--date=YYYY-MM-DD]
//   node --env-file=.env.sync scripts/sync-opd.mjs --backfill=30
//
// Env (.env.sync, same as the bed worker): HIS_* (SELECT-only HOSxP
// account) and WAIT_SYNC_DATABASE_URL (role bkh_wait_sync).
//
// One run:
//   1. PostgreSQL: open (unfinalized) earlier days of opd_daily, the stored
//      clinic list + routes and their age
//   2. HOSxP (scripts/lib/hosxp-opd.mjs): clock, department names, clinics +
//      routes of the last 28 days (only when the stored ones are older than
//      6 h), today's visits, doctors active in the last hour, and the
//      visits of every open earlier day (to finalize it)
//   3. PostgreSQL, ONE transaction (advisory lock): his_opd_clinic,
//      opd_route (when refreshed), sync_run (job 'opd'), opd_state
//      (replaced; with lab_waiting / longest_screen_wait_lab, db/018, and
//      its split lab_not_received / lab_in_lab / lab_since_* /
//      lab_longest_minutes, db/020),
//      opd_state_origin (RESTRICTED, replaced: opd_state split
//      by origin department, from the same visits, db/012), opd_hourly + opd_daily of today (replaced / upserted),
//      opd_flow of today (replaced: where every visit of the day is now,
//      the buckets sum to COUNT(*) FROM ovst), opd_waiter (RESTRICTED,
//      replaced: HN + queue number of the visits waiting now, db/010,
//      with lab_pending_since of db/018 and lab_received_at of db/020 —
//      write-only for this role, never printed or logged), earlier open
//      days recomputed and finalized (with their opd_daily_origin,
//      opd_daily_group, opd_daily_lab and opd_daily_clinic_group, db/019 /
//      db/020 / db/021)
//   4. on failure: rollback, a sync_run row (job 'opd', ok = false, short
//      error code only), exit code 1
// Re-running is safe: every write is an upsert / replace.
//
// HOSxP safety (scripts/lib/hosxp.mjs "Query safety", README "HOSxP query
// safety"), besides the server-side limit of every statement (10 s):
// - Guard "opd" (db/015 his_guard, scripts/lib/pg-sync.mjs): a run reads
//   HOSxP only after it took the guard; it keeps it for at most
//   RUN_LEASE_MINUTES. Another run (cron overlap, a run by hand, or after
//   a killed run) is skipped meanwhile: exit 0 for cron runs, 1 for runs
//   with --backfill / --resegment / --resteps (they wait up to 1 min
//   first). After a "heavy" failure (timeout, query killed, lost
//   connection, budget used up) the next runs are skipped for 15, 30, then
//   60 min, so a slow HOSxP is never asked again every 5 minutes. Skipped
//   runs write nothing: the board shows "stale" after 15 min.
// - HOSxP time per run: 60 s for cron runs, 10 min with those options.
// - Routes are refreshed at most once per ROUTE_RETRY_MINUTES (guard
//   "opd_routes", released when new routes are stored). If the refresh
//   fails with a statement timeout, a refused query plan or when it takes
//   longer than its limit (scripts/lib/hosxp-opd.mjs fetchRoutes), the run
//   goes on with the stored routes while they are at most
//   ROUTE_FALLBACK_MAX_HOURS old, and logs a line with "WARNING". Older or
//   none: the run fails (ROUTES_UNAVAILABLE) without asking HOSxP again
//   before the next allowed refresh. Partial routes are never stored.
//   After a heavy refresh failure (statement timeout, too slow) the next
//   refresh waits 60, 120, 240, then 360 min, and the run reads only what
//   the board needs now (today); open earlier days, --backfill, --resegment
//   and --resteps wait for a later run (with these options: exit 1). The
//   connection is used further after a statement timeout: the server ended
//   the statement and answered with an error, so the session is intact. A
//   KILL QUERY by an administrator (HIS_QUERY_KILLED) ends the run instead.
// - Nothing here stops a query on the server (the HOSxP account may only
//   SELECT; we never send KILL): only the server's statement limit does.
//   The client timeout and destroying the connection protect this process.
// - --check-his-limit: deploy check, no PostgreSQL. EXPLAIN of today's
//   route and visit queries through execute() with parameters, then
//   SELECT SLEEP(3) with a 1 s statement limit (costs HOSxP 1 s). Exit 0
//   only when the server stopped it within 2.5 s; 3 when a plan is refused;
//   1 otherwise (then roll back: README "Upgrade notes for 015").
//
// Merged clinics (db/014, scripts/lib/hosxp-opd.mjs "Merged clinics"): the
// rules are read from opd_clinic_config at the start of every run, the dry
// run included, and applied to everything read from HOSxP and to the
// stored routes. The ok line has their number; ignored rules give a
// WARNING line (MERGE_RULES_IGNORED).
//
// --dry-run: steps 1-2 without the guard and without writing; PostgreSQL
//   only for one read of the merge rules (routes always read from HOSxP;
//   same statement limit, 2 min of HOSxP time);
//   prints what would be written, plus an independent COUNT(*) of ovst to
//   cross-check the flow total and the waiter COUNTS per clinic against the
//   board (never an HN), and whether the origins add up to their clinics
//   (OK / MISMATCH and hospital totals only). offsiteVisits = all visits
//   read that are marked as off-site; the flow bucket 'offsite' leaves out
//   those that are ER or admitted. --date=YYYY-MM-DD: report that day as a
//   closed day instead of today (verification; its flow = where that day's
//   visits are now, by HOSxP's current cur_dep).
// --backfill=N (1-92): also write finalized rows for the N days before
//   today that have no opd_daily rows yet (first install).
// --resegment=N (1-92): recompute ONLY the wait-segment columns (db/009:
//   screening -> doctor, doctor -> medicine) of the finalized days among
//   the N days before today (days finalized before db/009). Nothing else
//   of a finalized day changes.
// --resteps=N (1-92): recompute ONLY the service-step columns (db/011, with
//   their no-lab total of db/017), the origins (db/012), the provincial
//   groups (db/019), the lab turnaround (db/020) and the per-clinic groups
//   (db/021) of the finalized days among the N days before today (older days:
//   scripts/backfill-opd.mjs --steps-only), both from the SAME recount of what HOSxP holds now and in the
//   same transaction. visits, seen, segments, opd_hourly, finalized_at and
//   updated_at stay as they are, so steps_n can be higher than the frozen
//   seen, and the origins' seen (of the recount) can differ from it.
//   - Every row of the day is updated: a clinic without qualifying visits
//     in the recount gets 0, steps_at and origins_at too, so no day is
//     left half recomputed. No row is added: visits of a clinic without a
//     row are left out of the steps and the origins, and the log counts
//     those that qualify for the steps.
//   - A day that may be a bad HOSxP read is skipped (its steps and origins
//     do not change) and logged: COUNT_MISMATCH (the visits read differ from
//     COUNT(*) FROM ovst), NO_VISITS, or NONE_SEEN (nobody seen, but the
//     stored day has visits seen). When the only doctor exams read are of
//     off-site visits, "nobody seen" is accepted if there are at least as
//     many of them as the stored seen (older code counted them): the read
//     then explains the stored figure. Fewer still mean NONE_SEEN.
// --resegment / --resteps are extra steps of a normal run (today is synced
// too). They can be repeated and combined; --dry-run ignores them.
//
// Province standard query (db/022, scripts/lib/hosxp-opd-std.mjs): every
// non-dry run also computes up to STD_DAYS_PER_RUN days of the last
// STD_CATCHUP_DAYS days before today that have no opd_std_day row, read
// LAST (after everything the board needs) under the guard "opd_std"; a
// failure is logged as a WARNING, never fails the run, and backs that guard
// off (60, 120, 240, 360 min). Older days: backfill-opd.mjs
// --province-std-only. Without db/022 nothing is done. The dry run reports
// the hospital totals of the reported day (provinceStandard; "today" = the
// provisional figures below).
//
// Today's provisional figures (db/023, "ค่าเฉลี่ยวันนี้" of /opd): with
// db/023 every non-dry run also reads the standard query of today (one
// day, ~0.1 s) FIRST in the same guarded step (guard "opd_std", same
// back-off), drug and total only of closed visits (hosxp-opd-std.mjs header
// "Today"), and replaces opd_std_today_* in a SAVEPOINT of the run's
// transaction: a failed read or write is a WARNING, the board is written
// as usual. Never written to opd_std_day / opd_std_group (closed days only).
//
// Spclty figures (db/025, the แบบจังหวัด tab "แบ่งตาม สาขา"): with db/025 the
// same reads (no extra HOSxP query: the spclty names come with the
// departments) are also grouped by ovst.spclty (aggregateStdSpclty) and
// written in the same transaction as the day / today above. A day computed
// before db/025 counts as missing for the catch-up, so the last
// STD_CATCHUP_DAYS days are recomputed by themselves; older days:
// backfill-opd.mjs --province-std-only.
//
// Bottleneck of today (db/024, "คอขวดวันนี้" of /opd): with db/024 every
// non-dry run that read today's standard rows (above) also joins them in
// memory with today's visits of the board (scripts/lib/opd-bottleneck.mjs:
// WIP, ages, in / out of the last hour and per hour, completed waits per
// stage, hospital and main_dep) and replaces opd_bottleneck_* in a
// SAVEPOINT. No HOSxP query of its own; when the standard read failed or was
// backed off, nothing is written (the page shows the older run and its
// time). A failed write logs "today's bottleneck not written". The live dry
// run prints the hospital totals ("bottleneck").

import { errCode, fetchClock, openHis, SyncError } from "./lib/hosxp.mjs";
import {
  addDays,
  addSteps,
  aggregateDay,
  aggregateGroups,
  aggregateLab,
  classifyFlow,
  clinicGroupsOf,
  emptyAgg,
  emptySteps,
  estimateWait,
  fetchDepartmentNames,
  fetchDoctorsActive,
  fetchRoutes,
  fetchVisitCount,
  fetchVisits as fetchDayVisits,
  fetchWaiterDetails,
  flowClassifier,
  checkMergeRules,
  mergeDep,
  checkRoutePlans,
  checkVisitsPlan,
  FLOW_BUCKETS,
  hisMs,
  LAB_SEGMENTS,
  listWaiters,
  stepStats,
  waitStats,
} from "./lib/hosxp-opd.mjs";
import {
  aggregateStd,
  aggregateStdSpclty,
  aggregateStdToday,
  checkStdPlan,
  fetchStdLookups,
  fetchStdVisits,
  stdText,
  stdTotals,
  stdVisitToday,
} from "./lib/hosxp-opd-std.mjs";
import { aggregateBottleneck, bottleneckText } from "./lib/opd-bottleneck.mjs";
import {
  clinicSetOf,
  dayRows,
  hasBottleneckTables,
  hasSpcltyTables,
  hasStdTables,
  hasStdTodayTables,
  LOCK_KEY,
  missingStdDays,
  restepsProblem,
  writeDay,
  writeBottleneck,
  writeStdDay,
  writeStdToday,
  writeSteps,
} from "./lib/opd-write.mjs";
import { backOffGuard, openPg, pgCode, readMergeRules, releaseGuard, tryGuard } from "./lib/pg-sync.mjs";

const ROUTE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const ROUTE_FALLBACK_MAX_HOURS = 7 * 24;
const ROUTE_RETRY_MINUTES = 60;
const RUN_LEASE_MINUTES = 15;
const STATEMENT_SECONDS = 10;
/** The province's standard query (db/022): days before today looked at by every run, and days read per run. */
const STD_CATCHUP_DAYS = 7;
const STD_DAYS_PER_RUN = 2;
/** Lease of the guard "opd_std" while a run reads them; after a failure 60, 120, 240, 360 min. */
const STD_LEASE_MINUTES = 15;
/** Route refresh errors after which the stored routes are used (the connection still works). */
const ROUTE_FALLBACK_CODES = /^HIS_(STATEMENT_TIMEOUT|ROUTES_SLOW|PLAN_[A-Z]+)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log("usage: node --env-file=.env.sync scripts/sync-opd.mjs [--dry-run [--date=YYYY-MM-DD]] [--backfill=N] [--resegment=N] [--resteps=N] | --check-his-limit");
  process.exit(0);
}
const dryRun = argv.includes("--dry-run");
const dateArg = argv.find((a) => a.startsWith("--date="))?.slice(7) ?? null;
const backfillArg = argv.find((a) => a.startsWith("--backfill="))?.slice(11) ?? null;
if (dateArg !== null && (!DATE_RE.test(dateArg) || !dryRun)) {
  console.error("--date=YYYY-MM-DD is only valid with --dry-run");
  process.exit(2);
}
const backfill = backfillArg === null ? 0 : Number(backfillArg);
if (!Number.isInteger(backfill) || backfill < 0 || backfill > 92) {
  console.error("--backfill=N: N must be 1-92");
  process.exit(2);
}
const resegmentArg = argv.find((a) => a.startsWith("--resegment="))?.slice(12) ?? null;
const resegment = resegmentArg === null ? 0 : Number(resegmentArg);
if (!Number.isInteger(resegment) || resegment < 0 || resegment > 92) {
  console.error("--resegment=N: N must be 1-92");
  process.exit(2);
}
const restepsArg = argv.find((a) => a.startsWith("--resteps="))?.slice(10) ?? null;
const resteps = restepsArg === null ? 0 : Number(restepsArg);
if (restepsArg !== null && !(Number.isInteger(resteps) && resteps >= 1 && resteps <= 92)) {
  console.error("--resteps=N: N must be 1-92");
  process.exit(2);
}

const ts = () => new Date().toISOString();

/** Segment summary for the dry-run report: stats + fill counts. */
function segReport(waits, excluded, base) {
  const { avg, median, p90 } = waitStats(waits);
  return { n: waits.length, excluded, recorded: waits.length + excluded, base, avg, median, p90 };
}

/**
 * Routes of this run: refreshed when `refresh`, else the stored ones. A
 * failed refresh falls back to the stored ones for ROUTE_FALLBACK_CODES.
 * -> { routes, fresh, warning (error code or null) }
 */
async function readRoutes(his, today, { stored, refresh, merge }) {
  if (!refresh) return { routes: stored, fresh: false, warning: null };
  try {
    return { routes: await fetchRoutes(his, today, { merge }), fresh: true, warning: null };
  } catch (err) {
    if (!stored || !(err instanceof SyncError) || !ROUTE_FALLBACK_CODES.test(err.code)) throw err;
    return { routes: stored, fresh: false, warning: err.code, heavy: err.heavy };
  }
}

/** Stored routes / clinics with the merge rules applied (they may be from before a rule). */
function mergeStoredRoutes(stored, merge) {
  if (!stored || merge.size === 0) return stored;
  const clinics = new Map();
  for (const [c, n] of stored.clinics) clinics.set(mergeDep(merge, c), (clinics.get(mergeDep(merge, c)) ?? 0) + n);
  return { ...stored, clinics, routes: stored.routes.map((x) => ({ ...x, clinicCode: mergeDep(merge, x.clinicCode) })) };
}

async function readHis(his, { routesStored, refreshRoutes, mergeRules, openDays, backfillDays, resegmentDays, restepsDays }) {
  const clock = await fetchClock(his);
  const today = dateArg ?? clock.today;
  const names = await fetchDepartmentNames(his);
  const { merge, ignored: mergeIgnored } = checkMergeRules(mergeRules, names);
  const r = await readRoutes(his, today, { stored: mergeStoredRoutes(routesStored, merge), refresh: refreshRoutes, merge });
  const routes = r.routes;
  // after a heavy route failure: only what the board needs now
  if (r.heavy) [openDays, backfillDays, resegmentDays, restepsDays] = [[], [], [], []];
  const fetchVisits = (his, day) => fetchDayVisits(his, day, merge);
  const visits = await fetchVisits(his, today);
  const doctors = dateArg ? new Map() : await fetchDoctorsActive(his, today, merge);
  const countCheck = dryRun ? await fetchVisitCount(his, today) : null;
  const closing = [];
  for (const day of new Set([...openDays, ...backfillDays])) {
    if (day < clock.today) closing.push({ day, visits: await fetchVisits(his, day) });
  }
  const closingDays = new Set(closing.map((c) => c.day));
  const reseg = [];
  for (const day of resegmentDays) {
    if (day < clock.today && !closingDays.has(day)) reseg.push({ day, visits: await fetchVisits(his, day) });
  }
  const restep = [];
  const restepSkipped = [];
  for (const { day, seen } of restepsDays) {
    if (day >= clock.today) continue;
    const dayVisits = reseg.find((c) => c.day === day)?.visits ?? (await fetchVisits(his, day));
    const ovstCount = await fetchVisitCount(his, day);
    const problem = restepsProblem(dayVisits, ovstCount, seen);
    if (problem) restepSkipped.push(`${day} ${problem} (read=${dayVisits.length} ovst=${ovstCount})`);
    else restep.push({ day, visits: dayVisits });
  }
  return {
    merge, mergeIgnored, clock, today, names, routes, routesFresh: r.fresh, routesWarning: r.warning, routesHeavy: Boolean(r.heavy), visits, doctors, closing, reseg,
    restep, restepSkipped, countCheck,
  };
}

function summarize(h) {
  const nowMs = dateArg ? null : hisMs(h.clock.now);
  const clinicSet = clinicSetOf(h.routes.clinics, h.visits, ...h.closing.map((c) => c.visits), ...h.reseg.map((c) => c.visits));
  const route = new Map(h.routes.routes.map((r) => [r.fromDep, r.clinicCode]));
  const todayAgg = aggregateDay(h.visits, clinicSet, route, nowMs);
  for (const c of clinicSet) if (!todayAgg.has(c)) todayAgg.set(c, emptyAgg());
  const today = dayRows(todayAgg, h.names).map((r) => ({
    ...r,
    doctorsActive: h.doctors.get(r.clinic) ?? 0,
    estimatedWait: nowMs === null ? null : estimateWait(r.e.waitingNow, r.e.seenLastHour),
  }));
  // groups (db/019): the same visits and clinic set as the rows of the day
  const closing = h.closing.map((c) => ({
    day: c.day,
    rows: dayRows(aggregateDay(c.visits, clinicSet, route, null), h.names),
    groups: aggregateGroups(c.visits, clinicSet),
    lab: aggregateLab(c.visits),
  }));
  const reseg = h.reseg.map((c) => ({
    day: c.day,
    rows: dayRows(aggregateDay(c.visits, clinicSet, route, null), h.names),
  }));
  // Own clinic set per day: a clinic that only an old day has must not be
  // added to his_opd_clinic or change the other days.
  const restep = h.restep.map((c) => {
    const set = clinicSetOf(h.routes.clinics, c.visits);
    return {
      day: c.day,
      rows: dayRows(aggregateDay(c.visits, set, route, null), h.names),
      groups: aggregateGroups(c.visits, set),
      lab: aggregateLab(c.visits),
    };
  });
  // The flow is always "now": cur_dep is HOSxP's current state (also for --date).
  const flow = classifyFlow(h.visits, clinicSet, route, hisMs(h.clock.now));
  const waiters = nowMs === null ? [] : listWaiters(h.visits, clinicSet, route, nowMs);
  return { nowMs, clinicSet, today, closing, reseg, restep, flow, waiters };
}

/**
 * RESTRICTED rows of wait.opd_waiter: listWaiters (with lab pending, the
 * same flag as the board's labWaiting) + fetchWaiterDetails (HN, queue no.,
 * X-ray). Visits without an HN are dropped (counted in the dry-run report
 * only). Never log or print these rows.
 */
function waiterRows(s, details, names) {
  const rows = [];
  for (const w of s.waiters) {
    const d = details.get(w.vn);
    if (!d) continue;
    rows.push({
      clinic: w.clinic,
      hn: d.hn,
      queueNo: d.oqueue,
      stage: w.stage,
      stale: w.stale,
      registeredAt: new Date(w.regMs).toISOString(),
      screenedAt: w.scrMs === null ? null : new Date(w.scrMs).toISOString(),
      minReg: Math.max(0, w.minutesSinceRegistration),
      minScr: w.minutesSinceScreening,
      curDep: w.curDep,
      curDepName: w.curDep ? (names.get(w.curDep) ?? `แผนก ${w.curDep}`).slice(0, 120) : null,
      labPending: w.labPending,
      labPendingSince: w.labPendingSinceMs === null ? null : new Date(w.labPendingSinceMs).toISOString(),
      labReceivedAt: w.labReceivedMs === null ? null : new Date(w.labReceivedMs).toISOString(),
      xrayOrdered: d.xrayOrdered,
    });
  }
  return rows;
}

const emptyWaiterCount = () => ({
  waiters: 0, waitersForDoctor: 0, labWaiting: 0, labNotReceived: 0, stale: 0, labPending: 0, xrayOrdered: 0, over180: 0, longestScreen: null,
});

/** Waiter COUNTS per clinic vs the board (dry run; no HN, no VN). */
function waiterReport(s, rows) {
  const per = new Map();
  for (const w of rows) {
    const e = per.get(w.clinic) ?? emptyWaiterCount();
    if (w.stale) e.stale += 1;
    else {
      e.waiters += 1;
      if (w.stage === "doctor") e.waitersForDoctor += 1;
      if (w.stage === "doctor" && w.labPending) {
        e.labWaiting += 1;
        if (w.labReceivedAt === null) e.labNotReceived += 1;
      }
      if (w.minScr !== null && w.minScr <= 480) e.longestScreen = Math.max(e.longestScreen ?? 0, w.minScr);
    }
    if (w.labPending) e.labPending += 1;
    if (w.xrayOrdered) e.xrayOrdered += 1;
    if ((w.minScr ?? w.minReg) > 180) e.over180 += 1;
    per.set(w.clinic, e);
  }
  const clinics = s.today
    .filter((r) => r.e.waitingNow > 0 || per.has(r.clinic))
    .map((r) => {
      const e = per.get(r.clinic) ?? emptyWaiterCount();
      return {
        clinic: r.clinic,
        boardWaitingNow: r.e.waitingNow,
        boardWaitingForDoctor: r.e.waitingForDoctor,
        boardLongestScreenWait: r.e.longestScreenWait,
        boardLabWaiting: r.e.labWaiting,
        boardLabNotReceived: r.e.labNotReceived,
        ...e,
        match:
          e.waiters === r.e.waitingNow &&
          e.waitersForDoctor === r.e.waitingForDoctor &&
          e.labWaiting === r.e.labWaiting &&
          e.labNotReceived === r.e.labNotReceived &&
          e.longestScreen === r.e.longestScreenWait,
      };
    });
  return {
    listed: s.waiters.length,
    withHn: rows.length,
    missingHn: s.waiters.length - rows.length,
    allMatch: clinics.every((c) => c.match),
    clinics,
  };
}

const ORIGIN_COUNTS = {
  visits: [(o) => o.visits, (r) => r.visits],
  seen: [(o) => o.seen, (r) => r.seen],
  waitingScreen: [(o) => o.waitingScreen.count, (r) => r.e.waitingNow - r.e.waitingForDoctor],
  waitingDoctor: [(o) => o.waitingDoctor.count, (r) => r.e.waitingForDoctor],
  ...Object.fromEntries(Object.keys(emptySteps()).map((k) => [`steps.${k}`, [(o) => o.steps[k], (r) => r.e.steps[k]]])),
};

/** RESTRICTED origins vs their clinics (dry run): OK / MISMATCH and hospital totals, nothing per clinic or origin. */
function originReport(s) {
  const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
  const checks = Object.values(ORIGIN_COUNTS);
  const match = s.today.every((r) => checks.every(([ofOrigin, ofClinic]) => sum(r.origins, ofOrigin) === ofClinic(r)));
  const all = s.today.flatMap((r) => r.origins);
  return {
    check: match ? "OK" : "MISMATCH",
    totals: {
      ...Object.fromEntries(Object.entries(ORIGIN_COUNTS).map(([k, [ofOrigin]]) => [k, sum(all, ofOrigin)])),
      leftWithoutDoctor: sum(all, (o) => o.leftWithoutDoctor),
      offsite: sum(all, (o) => o.offsite),
    },
  };
}

/**
 * Provincial groups of the day (db/019, aggregates only): seen and n of all groups (seen = totals.seen
 * when every clinic is in the board), and per row of the page (appointment x lab / X-ray / special).
 */
function groupsReport(groups) {
  const lx = (g) => g.lab || g.xray || g.special;
  const pick = (f) => {
    const steps = emptySteps();
    let seen = 0;
    for (const g of groups.filter(f)) {
      seen += g.seen;
      addSteps(steps, g.steps);
    }
    const st = stepStats(steps, seen);
    const total = st.n ? Math.round(((steps.waitScreen + steps.waitDoctor + steps.waitRx) / st.n / 60) * 10) / 10 : null;
    return { seen, n: st.n, waitScreen: st.waitScreen, waitDoctor: st.waitDoctor, waitRx: st.waitRx, total };
  };
  return {
    rows: groups.length,
    appt: pick((g) => g.appt && !lx(g)),
    apptLx: pick((g) => g.appt && lx(g)),
    walkIn: pick((g) => !g.appt && !lx(g)),
    walkInLx: pick((g) => !g.appt && lx(g)),
    all: pick(() => true),
  };
}

/**
 * Per-clinic groups (db/021, aggregates only): how many rows the day would
 * store, and "OK" when they add up exactly: per clinic to its seen, its
 * steps and its no-lab total (groups without lab), and over the clinics to
 * the provincial groups of the same visits. Else "MISMATCH".
 */
function clinicGroupsReport(rows, groups) {
  const key = (g) => [g.period, g.appt, g.lab, g.xray, g.special].join("|");
  const all = new Map();
  let count = 0;
  let ok = true;
  for (const r of rows) {
    const list = clinicGroupsOf(r.e);
    count += list.length;
    const steps = emptySteps();
    let seen = 0;
    let nolabN = 0;
    let nolabSec = 0;
    for (const g of list) {
      seen += g.seen;
      addSteps(steps, g.steps);
      if (!g.lab) {
        nolabN += g.steps.n;
        nolabSec += g.steps.waitScreen + g.steps.screen + g.steps.waitDoctor + g.steps.doctor + g.steps.waitRx;
      }
      const a = all.get(key(g)) ?? { seen: 0, steps: emptySteps() };
      a.seen += g.seen;
      addSteps(a.steps, g.steps);
      all.set(key(g), a);
    }
    const own = r.e.steps;
    if (seen !== r.seen || nolabN !== own.nolabN || nolabSec !== own.nolabSec) ok = false;
    for (const k of ["n", "waitScreen", "screen", "waitDoctor", "doctor", "waitRx"]) if (steps[k] !== own[k]) ok = false;
  }
  if (all.size !== groups.length) ok = false;
  for (const g of groups) {
    const a = all.get(key(g));
    if (!a || a.seen !== g.seen || JSON.stringify(a.steps) !== JSON.stringify(g.steps)) ok = false;
  }
  return { rows: count, check: ok ? "OK" : "MISMATCH" };
}

/** Lab and X-ray turnaround of the day (db/020, aggregates only): per row of the page and in all. */
function labReport(lab) {
  const avg = (t) => (t.n ? Math.round((t.sec / t.n / 60) * 10) / 10 : null);
  const seg = (t) => ({ n: t.n, avg: avg(t), over60: t.over60, over120: t.over120, dropped: t.dropped });
  const pick = (f) => {
    const sum = { labVisits: 0, xrayVisits: 0 };
    const tats = Object.fromEntries([...LAB_SEGMENTS, "xray"].map((k) => [k, { n: 0, sec: 0, over60: 0, over120: 0, dropped: 0 }]));
    for (const r of lab.filter(f)) {
      sum.labVisits += r.labVisits;
      sum.xrayVisits += r.xrayVisits;
      for (const [k, t] of Object.entries(tats)) for (const x of Object.keys(t)) t[x] += r[k][x];
    }
    return { ...sum, ...Object.fromEntries(Object.entries(tats).map(([k, t]) => [k, seg(t)])) };
  };
  return {
    rows: lab.length,
    appt: pick((r) => r.appt),
    walkIn: pick((r) => !r.appt),
    am: pick((r) => r.period === "AM"),
    pm: pick((r) => r.period === "PM"),
    all: pick(() => true),
  };
}

function dryRunReport(h, s) {
  const all = s.today.flatMap((r) => r.waits).sort((a, b) => a - b);
  const sum = (k) => s.today.reduce((n, r) => n + r.e[k], 0);
  const steps = emptySteps();
  for (const r of s.today) addSteps(steps, r.e.steps);
  return {
    dryRun: true,
    hisClock: h.clock,
    date: h.today,
    mode: s.nowMs === null ? "closed day" : "live",
    visitsRead: h.visits.length,
    mergeRules: h.merge.size,
    mergeRulesIgnored: h.mergeIgnored,
    offsiteVisits: h.visits.filter((v) => v.offsite).length,
    clinics: s.today
      .filter((r) => r.visits > 0 || r.e.waitingNow > 0)
      .sort((a, b) => b.visits - a.visits)
      .map((r) => ({
        clinic: r.clinic,
        name: r.name,
        visits: r.visits,
        seen: r.seen,
        waitingNow: r.e.waitingNow,
        waitingForDoctor: r.e.waitingForDoctor,
        labWaiting: r.e.labWaiting,
        labNotReceived: r.e.labNotReceived,
        labInLab: r.e.labInLab,
        labAvgSinceOrder: r.e.labSinceN ? Math.round((r.e.labSinceSum / r.e.labSinceN) * 10) / 10 : null,
        labLongestSinceOrder: r.e.labLongest,
        longestWait: r.e.longestWait,
        seenLastHour: r.e.seenLastHour,
        doctorsActive: r.doctorsActive,
        estimatedWait: r.estimatedWait,
        longestScreenWait: r.e.longestScreenWait,
        longestScreenWaitLab: r.e.longestScreenWaitLab,
        estimatedAfterScreen: s.nowMs === null ? null : estimateWait(r.e.waitingForDoctor, r.e.seenLastHour),
        regToDoctor: { avg: r.avg, median: r.median, p90: r.p90, within60Pct: r.within60 },
        screenToDoctor: segReport(r.e.screenWaits, r.e.screenExcluded, r.seen),
        doctorToRx: segReport(r.e.rxWaits, r.e.rxExcluded, r.e.seenWithRx),
        serviceSteps: stepStats(r.e.steps, r.seen),
      })),
    totals: {
      visits: sum("visits"),
      seen: sum("seen"),
      waitingNow: sum("waitingNow"),
      waitingForDoctor: sum("waitingForDoctor"),
      labWaiting: sum("labWaiting"),
      labNotReceived: sum("labNotReceived"),
      labInLab: sum("labInLab"),
      labAvgSinceOrder: sum("labSinceN") ? Math.round((sum("labSinceSum") / sum("labSinceN")) * 10) / 10 : null,
      labLongestSinceOrder: s.today.reduce((m, r) => (r.e.labLongest === null ? m : Math.max(m ?? 0, r.e.labLongest)), null),
      regToDoctor: waitStats(all),
      screenToDoctor: segReport(
        s.today.flatMap((r) => r.e.screenWaits).sort((a, b) => a - b),
        sum("screenExcluded"),
        sum("seen"),
      ),
      doctorToRx: segReport(
        s.today.flatMap((r) => r.e.rxWaits).sort((a, b) => a - b),
        sum("rxExcluded"),
        sum("seenWithRx"),
      ),
      serviceSteps: stepStats(steps, sum("seen")),
      provincialGroups: groupsReport(aggregateGroups(h.visits, s.clinicSet)),
      clinicGroups: clinicGroupsReport(s.today, aggregateGroups(h.visits, s.clinicSet)),
      labTurnaround: labReport(aggregateLab(h.visits)),
      longestScreenWait: s.today.reduce((m, r) => (r.e.longestScreenWait === null ? m : Math.max(m ?? 0, r.e.longestScreenWait)), null),
    },
    flow: {
      total: s.flow.total,
      ovstCount: h.countCheck,
      sum: Object.values(s.flow.counts).reduce((a, b) => a + b, 0),
      buckets: s.flow.counts,
      bucketsByCurDep: s.flow.byDep,
      boardWaitingNow: sum("waitingNow"),
      boardWaitingForDoctor: sum("waitingForDoctor"),
    },
    waiters: waiterReport(s, h.waiterRows),
    origins: originReport(s),
    hourly: Array.from({ length: 24 }, (_, hour) => {
      let arrived = 0, seen = 0, ws = 0, wn = 0, ss = 0, sn = 0;
      for (const r of s.today) {
        const x = r.hourly[hour];
        arrived += x.arrived; seen += x.seen; ws += x.waitSum; wn += x.waitN; ss += x.screenSum; sn += x.screenN;
      }
      return {
        hour, arrived, seen,
        avgWait: wn ? Math.round((ws / wn) * 10) / 10 : null,
        avgScreenWait: sn ? Math.round((ss / sn) * 10) / 10 : null,
      };
    }).filter((x) => x.arrived || x.seen),
    clinicSet: [...s.clinicSet].sort(),
    routes: h.routes.routes,
    provinceStandard: h.std,
    // db/024, live dry run only: hospital totals (no department figures)
    bottleneck: h.bottleneck ? bottleneckText(h.bottleneck.agg) : null,
    wouldFinalize: s.closing.map((c) => ({
      day: c.day,
      clinics: c.rows.filter((r) => r.visits > 0).map((r) => ({ clinic: r.clinic, visits: r.visits, seen: r.seen, median: r.median })),
    })),
  };
}

async function readPgState(client) {
  const open = await client.query(
    "SELECT DISTINCT visit_date::text AS d FROM opd_daily WHERE finalized_at IS NULL ORDER BY 1",
  );
  // the stored routes (also older ones: fallback) and their age
  const routeAge = await client.query("SELECT max(computed_at) AS at, count(*)::int AS n FROM opd_route");
  const at = routeAge.rows[0]?.at;
  let routesStored = null;
  if (at) {
    const r = await client.query("SELECT from_dep, clinic_code, visits, seen_share FROM opd_route");
    const c = await client.query("SELECT clinic_code, visits_28d FROM his_opd_clinic WHERE active");
    routesStored = {
      at: new Date(at).toISOString(),
      ageMs: Date.now() - new Date(at).getTime(),
      clinics: new Map(c.rows.map((x) => [x.clinic_code, Number(x.visits_28d)])),
      routes: r.rows.map((x) => ({ fromDep: x.from_dep, clinicCode: x.clinic_code, visits: Number(x.visits), share: Number(x.seen_share) })),
    };
  }
  let resegmentDays = [];
  if (resegment > 0) {
    const fin = await client.query(
      `SELECT DISTINCT visit_date::text AS d FROM opd_daily
        WHERE finalized_at IS NOT NULL AND visit_date >= current_date - $1::int AND visit_date < current_date
        ORDER BY 1`,
      [resegment],
    );
    resegmentDays = fin.rows.map((x) => x.d);
  }
  let restepsDays = []; // { day, seen (frozen) } of the days with only finalized rows
  if (resteps > 0) {
    const fin = await client.query(
      `SELECT visit_date::text AS d, sum(seen)::int AS seen FROM opd_daily
        WHERE visit_date >= current_date - $1::int AND visit_date < current_date
        GROUP BY visit_date HAVING bool_and(finalized_at IS NOT NULL)
        ORDER BY visit_date`,
      [resteps],
    );
    restepsDays = fin.rows.map((x) => ({ day: x.d, seen: x.seen }));
  }
  let backfillDays = [];
  if (backfill > 0) {
    const have = await client.query("SELECT DISTINCT visit_date::text AS d FROM opd_daily WHERE visit_date >= current_date - $1::int", [backfill]);
    const got = new Set(have.rows.map((x) => x.d));
    const todayPg = (await client.query("SELECT current_date::text AS d")).rows[0].d;
    for (let i = 1; i <= backfill; i++) {
      const d = addDays(todayPg, -i);
      if (!got.has(d)) backfillDays.push(d);
    }
  }
  // the province's standard query (db/022): the newest days without figures, before today (PostgreSQL clock)
  let stdDays = [];
  // db/025: the spclty figures are written with them (days computed before 025 count as missing)
  const spclty = (await hasStdTables(client)) && (await hasSpcltyTables(client));
  if (await hasStdTables(client)) {
    const todayPg = (await client.query("SELECT current_date::text AS d")).rows[0].d;
    stdDays = (await missingStdDays(client, addDays(todayPg, -STD_CATCHUP_DAYS), addDays(todayPg, -1), spclty)).slice(-STD_DAYS_PER_RUN);
  }
  // today's provisional figures (db/023)
  const stdToday = await hasStdTodayTables(client);
  // the bottleneck of today (db/024): needs today's standard rows (db/023)
  const bottleneck = stdToday && (await hasBottleneckTables(client));
  return { openDays: open.rows.map((x) => x.d), routesStored, backfillDays, resegmentDays, restepsDays, stdDays, stdToday, spclty, bottleneck };
}

/**
 * The province's standard query (db/022, scripts/lib/hosxp-opd-std.mjs) of
 * `days` (only those before HOSxP's today), read LAST in a run (after
 * everything the board needs): a failure never fails the run, it is
 * returned as `failed` (an error code) and the guard "opd_std" backs off
 * (60, 120, 240, 360 min). A day whose visits read differ from COUNT(*) of
 * ovst is skipped (a later run tries it again). withToday: also HOSxP's
 * today first (db/023, aggregateStdToday; no COUNT(*) check: visits arrive
 * between two reads). withSpclty (db/025): each day and today also get
 * `spclty` = { agg: aggregateStdSpclty, names } from the SAME visits (no
 * extra HOSxP query: the names come with the departments, fetchStdLookups).
 * -> { days: [{ day, agg, ovst, spclty }], today: { day, agg, spclty } | null, departments, skipped: [text], failed }
 */
async function readStd(his, days, hisToday, withToday, withSpclty) {
  const out = { days: [], today: null, departments: new Map(), skipped: [], failed: null };
  const todo = days.filter((d) => d < hisToday);
  if (todo.length === 0 && !withToday) return out;
  try {
    const lookups = await fetchStdLookups(his);
    out.departments = lookups.departments;
    const spcltyOf = (visits) => (withSpclty ? { agg: aggregateStdSpclty(visits, lookups.spclties), names: lookups.spclties } : null);
    if (withToday) {
      await checkStdPlan(his, hisToday);
      const visits = await fetchStdVisits(his, hisToday);
      // visits: raw rows, kept in memory for the bottleneck (db/024) only
      out.today = { day: hisToday, agg: aggregateStdToday(visits, out.departments), spclty: spcltyOf(visits.map(stdVisitToday)), visits };
    }
    for (const day of todo) {
      await checkStdPlan(his, day);
      const visits = await fetchStdVisits(his, day);
      const ovst = await fetchVisitCount(his, day);
      if (visits.length !== ovst) out.skipped.push(`${day} COUNT_MISMATCH (read=${visits.length} ovst=${ovst})`);
      else out.days.push({ day, agg: aggregateStd(visits, out.departments), ovst, spclty: spcltyOf(visits) });
    }
  } catch (err) {
    out.failed = err instanceof SyncError ? err.code : `HIS_${errCode(err)}`;
    out.days = [];
    out.today = null;
  }
  return out;
}

/** Dry run: the standard query of the reported day (hospital totals only; today = so far). */
async function readStdDry(his, day) {
  try {
    await checkStdPlan(his, day);
    const t0 = performance.now();
    const visits = await fetchStdVisits(his, day);
    const ms = Math.round(performance.now() - t0);
    const ovst = await fetchVisitCount(his, day);
    const { departments, spclties } = await fetchStdLookups(his);
    const agg = aggregateStd(visits, departments);
    // db/025: hospital totals of the spclty grouping (manual: admitted out)
    const sp = aggregateStdSpclty(visits, spclties);
    // db/023: what /opd shows for the day (drug and total only of closed visits)
    const prov = aggregateStdToday(visits, departments);
    const result = {
      day,
      countCheck: visits.length === ovst ? "OK" : "MISMATCH",
      ovst,
      readMs: ms,
      ...stdTotals(agg),
      text: stdText(agg),
      today: { closed: prov.closed, ...stdTotals(prov), text: stdText(prov) },
      spclty: { included: sp.included, groups: sp.groups.length, admitted: sp.groups.reduce((n, g) => n + (g.admitted ? g.visits : 0), 0) },
    };
    // the raw rows for the bottleneck (db/024) of a live dry run; non-enumerable: never printed
    Object.defineProperty(result, "visits", { value: visits, enumerable: false });
    return result;
  } catch (err) {
    return { day, failed: err instanceof SyncError ? err.code : `HIS_${errCode(err)}` };
  }
}

/**
 * --resegment: write ONLY the wait-segment columns of a finalized day
 * (opd_daily rows that exist; opd_hourly screen sums of their existing
 * hours, 0 for hours without a wait now, so that they still add up to the
 * day). Clinics without any visit in the recount are left as they are: it
 * has no guard against a bad read.
 * Visits / seen / registration waits of the finalized day stay untouched.
 */
async function writeSegments(client, day, rows) {
  const d = rows.filter((r) => r.visits > 0);
  const res = await client.query(
    `UPDATE opd_daily o
        SET screen_wait_minutes = CASE WHEN x.sw = '' THEN '{}'::int[] ELSE string_to_array(x.sw, ',')::int[] END,
            screen_excluded = x.sx,
            rx_wait_minutes = CASE WHEN x.rw = '' THEN '{}'::int[] ELSE string_to_array(x.rw, ',')::int[] END,
            rx_excluded = x.rx, seen_with_rx = x.swr, segments_at = now()
       FROM unnest($2::text[], $3::text[], $4::int[], $5::text[], $6::int[], $7::int[]) AS x(c, sw, sx, rw, rx, swr)
      WHERE o.visit_date = $1::date AND o.clinic_code = x.c AND o.finalized_at IS NOT NULL`,
    [
      day,
      d.map((r) => r.clinic),
      d.map((r) => r.e.screenWaits.join(",")),
      d.map((r) => r.e.screenExcluded),
      d.map((r) => r.e.rxWaits.join(",")),
      d.map((r) => r.e.rxExcluded),
      d.map((r) => r.e.seenWithRx),
    ],
  );
  const hc = [], hh = [], hss = [], hsn = [];
  for (const r of d) {
    r.hourly.forEach((x, hour) => {
      hc.push(r.clinic); hh.push(hour); hss.push(x.screenSum); hsn.push(x.screenN);
    });
  }
  await client.query(
    `UPDATE opd_hourly h SET screen_wait_sum = x.ss, screen_wait_n = LEAST(x.sn, h.seen)
       FROM unnest($2::text[], $3::int[], $4::int[], $5::int[]) AS x(c, hr, ss, sn)
      WHERE h.visit_date = $1::date AND h.clinic_code = x.c AND h.hour = x.hr`,
    [day, hc, hh, hss, hsn],
  );
  return res.rowCount;
}

async function writePg(client, h, s, startedAt) {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]);

  const codes = [...s.clinicSet].sort();
  await client.query(
    `INSERT INTO his_opd_clinic (clinic_code, his_name, active, visits_28d, synced_at)
     SELECT x.c, x.name, true, x.n, now() FROM unnest($1::text[], $2::text[], $3::int[]) AS x(c, name, n)
     ON CONFLICT (clinic_code) DO UPDATE
       SET his_name = EXCLUDED.his_name, active = true, synced_at = now(),
           visits_28d = CASE WHEN $4::boolean THEN EXCLUDED.visits_28d ELSE his_opd_clinic.visits_28d END`,
    [codes, codes.map((c) => h.names.get(c) ?? `แผนก ${c}`), codes.map((c) => h.routes.clinics.get(c) ?? 0), h.routesFresh],
  );
  if (h.routesFresh) {
    await client.query("UPDATE his_opd_clinic SET active = false, synced_at = now() WHERE active AND NOT (clinic_code = ANY($1::text[]))", [codes]);
    await client.query("DELETE FROM opd_route");
    const r = h.routes.routes.filter((x) => s.clinicSet.has(x.clinicCode));
    await client.query(
      `INSERT INTO opd_route (from_dep, clinic_code, visits, seen_share, computed_at)
       SELECT x.d, x.c, x.v, x.s, now() FROM unnest($1::text[], $2::text[], $3::int[], $4::numeric[]) AS x(d, c, v, s)`,
      [r.map((x) => x.fromDep), r.map((x) => x.clinicCode), r.map((x) => x.visits), r.map((x) => x.share)],
    );
    // the next refresh is due in 6 h (opd_route.computed_at), not after the retry pause
    await releaseGuard(client, "opd_routes");
  }

  const [run] = (
    await client.query(
      `INSERT INTO sync_run (started_at, finished_at, ok, his_today, job) VALUES ($1, clock_timestamp(), true, $2, 'opd') RETURNING id`,
      [startedAt, h.today],
    )
  ).rows;

  await client.query("DELETE FROM opd_state");
  const t = s.today;
  await client.query(
    `INSERT INTO opd_state (clinic_code, sync_run_id, visit_date, waiting_now, waiting_for_doctor, longest_wait_minutes,
                            seen_today, visits_today, seen_last_hour, doctors_active, wait_minutes,
                            screen_wait_minutes, screen_excluded, rx_wait_minutes, rx_excluded, seen_with_rx,
                            longest_screen_wait_minutes, lab_waiting, longest_screen_wait_lab,
                            lab_not_received, lab_in_lab, lab_since_sum, lab_since_n, lab_longest_minutes)
     SELECT x.c, $1::bigint, $2::date, x.wn, x.wfd, x.lw, x.st, x.vt, x.slh, x.da,
            CASE WHEN x.waits = '' THEN '{}'::int[] ELSE string_to_array(x.waits, ',')::int[] END,
            CASE WHEN x.sw = '' THEN '{}'::int[] ELSE string_to_array(x.sw, ',')::int[] END, x.sx,
            CASE WHEN x.rw = '' THEN '{}'::int[] ELSE string_to_array(x.rw, ',')::int[] END, x.rx, x.swr, x.lsw,
            x.lab, x.lsl, x.lnr, x.lil, x.lss, x.lsn, x.llm
       FROM unnest($3::text[], $4::int[], $5::int[], $6::int[], $7::int[], $8::int[], $9::int[], $10::int[], $11::text[],
                   $12::text[], $13::int[], $14::text[], $15::int[], $16::int[], $17::int[], $18::int[], $19::boolean[],
                   $20::int[], $21::int[], $22::int[], $23::int[], $24::int[])
            AS x(c, wn, wfd, lw, st, vt, slh, da, waits, sw, sx, rw, rx, swr, lsw, lab, lsl, lnr, lil, lss, lsn, llm)`,
    [
      run.id,
      h.today,
      t.map((r) => r.clinic),
      t.map((r) => r.e.waitingNow),
      t.map((r) => r.e.waitingForDoctor),
      t.map((r) => r.e.longestWait),
      t.map((r) => r.seen),
      t.map((r) => r.visits),
      t.map((r) => r.e.seenLastHour),
      t.map((r) => r.doctorsActive),
      t.map((r) => r.waits.join(",")),
      t.map((r) => r.e.screenWaits.join(",")),
      t.map((r) => r.e.screenExcluded),
      t.map((r) => r.e.rxWaits.join(",")),
      t.map((r) => r.e.rxExcluded),
      t.map((r) => r.e.seenWithRx),
      t.map((r) => r.e.longestScreenWait),
      t.map((r) => r.e.labWaiting),
      t.map((r) => r.e.longestScreenWaitLab),
      t.map((r) => r.e.labNotReceived),
      t.map((r) => r.e.labInLab),
      t.map((r) => r.e.labSinceSum),
      t.map((r) => r.e.labSinceN),
      t.map((r) => r.e.labLongest),
    ],
  );

  // RESTRICTED (db/012): replace the origins (earlier days go too).
  await client.query("DELETE FROM opd_state_origin");
  const o = t.flatMap((r) => r.origins.map((x) => ({ clinic: r.clinic, ...x })));
  await client.query(
    `INSERT INTO opd_state_origin (clinic_code, origin_code, origin_name, sync_run_id, visit_date, visits,
                                   screen_waiting, screen_over180, screen_longest,
                                   doctor_waiting, doctor_over180, doctor_longest,
                                   seen, reg_screen_sum, reg_screen_n, screen_doctor_sum, screen_doctor_n,
                                   left_without_doctor, offsite)
     SELECT x.c, x.o, x.name, $1::bigint, $2::date, x.v, x.sw, x.so, x.sl, x.dw, x.dov, x.dl,
            x.s, x.rs, x.rn, x.ds, x.dn, x.lwd, x.os
       FROM unnest($3::text[], $4::text[], $5::text[], $6::int[], $7::int[], $8::int[], $9::int[], $10::int[],
                   $11::int[], $12::int[], $13::int[], $14::int[], $15::int[], $16::int[], $17::int[], $18::int[],
                   $19::int[])
            AS x(c, o, name, v, sw, so, sl, dw, dov, dl, s, rs, rn, ds, dn, lwd, os)`,
    [
      run.id,
      h.today,
      o.map((x) => x.clinic),
      o.map((x) => x.code),
      o.map((x) => x.name),
      o.map((x) => x.visits),
      o.map((x) => x.waitingScreen.count),
      o.map((x) => x.waitingScreen.over180),
      o.map((x) => x.waitingScreen.longest),
      o.map((x) => x.waitingDoctor.count),
      o.map((x) => x.waitingDoctor.over180),
      o.map((x) => x.waitingDoctor.longest),
      o.map((x) => x.seen),
      o.map((x) => x.regToScreen.sum),
      o.map((x) => x.regToScreen.n),
      o.map((x) => x.screenToDoctor.sum),
      o.map((x) => x.screenToDoctor.n),
      o.map((x) => x.leftWithoutDoctor),
      o.map((x) => x.offsite),
    ],
  );

  // RESTRICTED (db/010): replace the waiters (earlier days go too).
  await client.query("DELETE FROM opd_waiter");
  const w = h.waiterRows;
  await client.query(
    `INSERT INTO opd_waiter (visit_date, clinic_code, hn, queue_no, stage, stale, registered_at, screened_at,
                             minutes_since_registration, minutes_since_screening, cur_dep, cur_dep_name,
                             lab_pending, xray_ordered, sync_run_id, lab_pending_since, lab_received_at)
     SELECT $1::date, x.c, x.hn, x.q, x.st, x.stale, x.reg, x.scr, x.mr, x.ms, x.dep, x.depn, x.lab, x.xr, $2::bigint,
            x.labs, x.labr
       FROM unnest($3::text[], $4::text[], $5::int[], $6::text[], $7::boolean[], $8::timestamptz[], $9::timestamptz[],
                   $10::int[], $11::int[], $12::text[], $13::text[], $14::boolean[], $15::boolean[], $16::timestamptz[],
                   $17::timestamptz[])
            AS x(c, hn, q, st, stale, reg, scr, mr, ms, dep, depn, lab, xr, labs, labr)`,
    [
      h.today,
      run.id,
      w.map((x) => x.clinic),
      w.map((x) => x.hn),
      w.map((x) => x.queueNo),
      w.map((x) => x.stage),
      w.map((x) => x.stale),
      w.map((x) => x.registeredAt),
      w.map((x) => x.screenedAt),
      w.map((x) => x.minReg),
      w.map((x) => x.minScr),
      w.map((x) => x.curDep),
      w.map((x) => x.curDepName),
      w.map((x) => x.labPending),
      w.map((x) => x.xrayOrdered),
      w.map((x) => x.labPendingSince),
      w.map((x) => x.labReceivedAt),
    ],
  );

  await client.query("DELETE FROM opd_flow WHERE visit_date = $1", [h.today]);
  await client.query(
    `INSERT INTO opd_flow (visit_date, bucket, visits, sync_run_id, updated_at)
     SELECT $1::date, x.b, x.n, $2::bigint, now() FROM unnest($3::text[], $4::int[]) AS x(b, n)`,
    [h.today, run.id, FLOW_BUCKETS, FLOW_BUCKETS.map((b) => s.flow.counts[b])],
  );

  for (const c of s.closing) await writeDay(client, c.day, c.rows, true, c.groups, c.lab);
  for (const c of s.reseg) await writeSegments(client, c.day, c.rows);
  let stepsLeftOut = 0;
  for (const c of s.restep) stepsLeftOut += await writeSteps(client, c.day, c.rows, c.groups, c.lab);
  await writeDay(client, h.today, s.today, false);
  for (const x of h.std?.days ?? []) await writeStdDay(client, x.day, x.agg, h.std.departments, x.ovst, "sync", x.spclty);
  // db/023: today's provisional figures; a failed write never fails the board
  if (h.std?.today) {
    await client.query("SAVEPOINT std_today");
    try {
      await writeStdToday(client, h.std.today.day, h.std.today.agg, h.std.departments, h.std.today.agg.closed, h.std.today.spclty);
      await client.query("RELEASE SAVEPOINT std_today");
    } catch (err) {
      await client.query("ROLLBACK TO SAVEPOINT std_today");
      h.std.todayWriteFailed = pgCode(err);
    }
  }
  // db/024: the bottleneck of today; a failed write never fails the board
  if (h.bottleneck) {
    await client.query("SAVEPOINT bottleneck");
    try {
      await writeBottleneck(client, h.today, h.bottleneck.nowAt, h.bottleneck.agg);
      await client.query("RELEASE SAVEPOINT bottleneck");
    } catch (err) {
      await client.query("ROLLBACK TO SAVEPOINT bottleneck");
      h.bottleneckWriteFailed = pgCode(err);
    }
  }

  await client.query("COMMIT");
  return { runId: run.id, stepsLeftOut };
}

async function logFailure(client, startedAt, code) {
  try {
    await client.query(
      `INSERT INTO sync_run (started_at, finished_at, ok, error_code, job) VALUES ($1, clock_timestamp(), false, $2, 'opd')`,
      [startedAt, code.slice(0, 60)],
    );
  } catch {
    // PostgreSQL itself is the problem; the cron log has the code.
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Takes the run guard; a run by hand waits up to 1 min for another run, never for a back-off. */
async function takeRunGuard(client) {
  for (let attempt = 1; ; attempt++) {
    const g = await tryGuard(client, "opd", RUN_LEASE_MINUTES);
    if (g.ok || g.failures > 0 || !manual || attempt >= 12) return g;
    await sleep(5_000);
  }
}

/** Which routes a (non dry) run may use and whether it may refresh them; throws ROUTES_UNAVAILABLE. */
async function planRoutes(client, stored) {
  if (stored && stored.ageMs <= ROUTE_MAX_AGE_MS) return { refreshRoutes: false, routesStored: stored };
  const usable = stored && stored.ageMs <= ROUTE_FALLBACK_MAX_HOURS * 3_600_000 ? stored : null;
  if ((await tryGuard(client, "opd_routes", ROUTE_RETRY_MINUTES)).ok) return { refreshRoutes: true, routesStored: usable };
  if (!usable) throw new SyncError("ROUTES_UNAVAILABLE", "no usable routes and no refresh allowed yet");
  return { refreshRoutes: false, routesStored: usable, waiting: true };
}

const manual = backfill > 0 || resegment > 0 || resteps > 0;

/** --check-his-limit (header). -> exit code */
async function checkHisLimit() {
  let his = null;
  try {
    his = await openHis({ statementSeconds: 1, budgetMs: 30_000 });
    const { today } = await fetchClock(his);
    try {
      await checkRoutePlans(his, today);
      await checkVisitsPlan(his, today);
      console.log(`${ts()} check: EXPLAIN through execute() ok, plans allowed (${today})`);
    } catch (err) {
      if (!(err instanceof SyncError) || !err.code.startsWith("HIS_PLAN_")) throw err;
      console.error(`${ts()} check: plan refused (${err.code})`);
      return 3;
    }
    const t0 = performance.now();
    let result;
    try {
      const [row] = await his.query("SELECT SLEEP(:s) AS slept", { s: 3 });
      result = `SLEEP returned ${Number(row?.slept)}`;
      // SLEEP() returns 1 when it was interrupted
      if (Number(row?.slept) !== 1) result += " (not stopped)";
    } catch (err) {
      result = err instanceof SyncError ? err.code : "ERROR";
    }
    const ms = Math.round(performance.now() - t0);
    const ok = ms <= 2_500 && (result === "HIS_STATEMENT_TIMEOUT" || result === "SLEEP returned 1");
    console.log(`${ts()} check: statement limit ${ok ? "OK" : "NOT IN FORCE"}: ${result} after ${ms} ms`);
    return ok ? 0 : 1;
  } catch (err) {
    console.error(`${ts()} check FAILED: ${err instanceof SyncError ? err.code : `HIS_${errCode(err)}`}`);
    return 1;
  } finally {
    if (his) await his.close();
  }
}

async function main() {
  const startedAt = new Date();
  let client = null;
  let his = null;
  let stage = "his";
  let guard = false;
  let heavy = false;
  let stdGuard = false;
  let stdFailed = false;
  try {
    let pgState = { openDays: [], routesStored: null, refreshRoutes: true, backfillDays: [], resegmentDays: [], restepsDays: [] };
    if (dryRun) {
      stage = "pg";
      // the dry run reads only the merge rules from PostgreSQL
      const pg = await openPg("bkh-wait-sync-opd-dry");
      try {
        pgState.mergeRules = await readMergeRules(pg);
      } finally {
        await pg.end().catch(() => {});
      }
    } else {
      stage = "pg";
      client = await openPg("bkh-wait-sync-opd");
      const g = await takeRunGuard(client);
      if (!g.ok) {
        console.log(`${ts()} opd sync skipped: ${g.failures > 0 ? `HOSxP back-off after ${g.failures} slow or stopped run(s)` : "another run holds the guard"}`);
        if (manual) process.exitCode = 1;
        return;
      }
      guard = true;
      pgState = await readPgState(client);
      pgState.mergeRules = await readMergeRules(client);
      Object.assign(pgState, await planRoutes(client, pgState.routesStored));
      if (pgState.waiting) {
        console.error(`${ts()} opd sync WARNING: routes of ${pgState.routesStored.at} are used, a refresh is not allowed yet`);
      }
    }
    stage = "his";
    his = await openHis({ statementSeconds: STATEMENT_SECONDS, budgetMs: manual ? 600_000 : dryRun ? 120_000 : 60_000 });
    const h = await readHis(his, pgState);
    if (h.mergeIgnored) console.error(`${ts()} opd sync WARNING: MERGE_RULES_IGNORED ${h.mergeIgnored} of ${pgState.mergeRules.length}`);
    if (h.routesWarning) {
      console.error(
        `${ts()} opd sync WARNING: routes not refreshed (${h.routesWarning}), routes of ${h.routes.at} are used` +
          (h.routesHeavy ? "; earlier days and extra options wait for a later run" : ""),
      );
    }
    const s = summarize(h);
    // RESTRICTED: HN / queue no. of the visits waiting now (db/010)
    const details = s.waiters.length ? await fetchWaiterDetails(his, s.waiters.map((x) => x.vn)) : new Map();
    h.waiterRows = waiterRows(s, details, h.names);
    // the province's standard query (db/022): last, a failure here never fails the run
    h.std = null;
    if (dryRun) h.std = await readStdDry(his, h.today);
    else if (pgState.stdDays.length > 0 || pgState.stdToday) {
      stage = "pg";
      const g = await tryGuard(client, "opd_std", STD_LEASE_MINUTES);
      stage = "his";
      if (g.ok) {
        stdGuard = true;
        h.std = await readStd(his, pgState.stdDays, h.clock.today, pgState.stdToday, pgState.spclty);
        stdFailed = Boolean(h.std.failed);
      }
    }
    await his.close();
    his = null;
    // the bottleneck of today (db/024): from the two reads above, no HOSxP query of its own
    h.bottleneck = null;
    const stdTodayVisits = dryRun ? h.std?.visits : h.std?.today?.visits;
    if (!dateArg && stdTodayVisits && (dryRun || pgState.bottleneck)) {
      const route = new Map(h.routes.routes.map((r) => [r.fromDep, r.clinicCode]));
      const nowMs = hisMs(h.clock.now);
      h.bottleneck = {
        nowAt: new Date(nowMs).toISOString(),
        agg: aggregateBottleneck(h.visits, stdTodayVisits, flowClassifier(s.clinicSet, route, nowMs), nowMs),
      };
    }

    if (dryRun) {
      console.log(JSON.stringify(dryRunReport(h, s), null, 2));
      return;
    }
    stage = "pg";
    if (h.routesHeavy) {
      await backOffGuard(client, "opd_routes", ROUTE_RETRY_MINUTES, 360);
      if (manual) process.exitCode = 1;
    }
    const { runId, stepsLeftOut } = await writePg(client, h, s, startedAt);
    if (stdGuard) {
      stdGuard = false;
      await (stdFailed ? backOffGuard(client, "opd_std", 60, 360) : releaseGuard(client, "opd_std"));
    }
    if (h.std?.failed) console.error(`${ts()} opd sync WARNING: standard query not read (${h.std.failed}); a later run tries again`);
    for (const x of h.std?.skipped ?? []) console.error(`${ts()} opd sync WARNING: standard query ${x}: not written`);
    if (h.std?.todayWriteFailed) console.error(`${ts()} opd sync WARNING: today's standard figures not written (${h.std.todayWriteFailed})`);
    if (h.bottleneckWriteFailed) console.error(`${ts()} opd sync WARNING: today's bottleneck not written (${h.bottleneckWriteFailed})`);
    const waiting = s.today.reduce((n, r) => n + r.e.waitingNow, 0);
    const seen = s.today.reduce((n, r) => n + r.seen, 0);
    console.log(
      `${ts()} opd sync ok: run ${runId}, ${h.today}, ${s.clinicSet.size} clinic(s), waiting ${waiting}, seen ${seen}, visits ${s.flow.total}, waiter rows ${h.waiterRows.length}` +
        (h.routesFresh ? ", routes refreshed" : "") +
        (h.merge.size ? `, merge rules ${h.merge.size}` : "") +
        (h.closing.length ? `, finalized ${h.closing.map((c) => c.day).join(" ")}` : "") +
        (h.reseg.length ? `, resegmented ${h.reseg.length} day(s)` : "") +
        (resteps ? `, resteps ${h.restep.length} day(s)` : "") +
        (stepsLeftOut ? `, ${stepsLeftOut} visit(s) of clinics without a row left out of the steps` : "") +
        (h.restepSkipped.length ? `, resteps SKIPPED ${h.restepSkipped.join(", ")}` : "") +
        (h.std?.days?.length ? `, standard query ${h.std.days.map((x) => x.day).join(" ")}` : "") +
        (h.std?.today && !h.std.todayWriteFailed ? `, standard today ${h.std.today.agg.included} visit(s)` : "") +
        (h.bottleneck && !h.bottleneckWriteFailed ? `, bottleneck ${h.bottleneck.agg.rows.length} row(s)` : "") +
        `, ${Date.now() - startedAt.getTime()} ms`,
    );
  } catch (err) {
    const code = stage === "his" && !(err instanceof SyncError) ? `HIS_${errCode(err)}` : pgCode(err);
    heavy = err instanceof SyncError && err.heavy;
    console.error(`${ts()} opd sync FAILED: ${code}${err instanceof SyncError && err.message !== code ? ` (${err.message})` : ""}`);
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
      await logFailure(client, startedAt, code);
    }
    process.exitCode = 1;
  } finally {
    if (his) await his.close();
    if (client) {
      if (stdGuard) {
        // the run failed after the read: back off only when the standard query itself failed
        await (stdFailed ? backOffGuard(client, "opd_std", 60, 360) : releaseGuard(client, "opd_std")).catch(() => {});
      }
      if (guard) {
        // the lease ends on its own if this fails
        await (heavy ? backOffGuard(client, "opd") : releaseGuard(client, "opd")).catch(() => {});
      }
      await client.end().catch(() => {});
    }
  }
}

if (argv.includes("--check-his-limit")) process.exitCode = await checkHisLimit();
else await main();

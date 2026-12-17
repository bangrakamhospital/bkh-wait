// HOSxP (read-only) queries + aggregation for the OPD "waiting to see a
// doctor" board, used ONLY by the OPD sync worker (scripts/sync-opd.mjs).
// Connection / error handling: scripts/lib/hosxp.mjs. Aggregates only, with
// ONE exception (same pattern as the bed HN, db/006): the waiters of today
// (header "Waiters"). fetchVisits keeps the VN in memory as the join key
// for that lookup only; fetchWaiterDetails returns the HN + queue number of
// the visits waiting now, which the worker writes ONLY to the restricted
// table wait.opd_waiter (db/010, readable solely through the audited
// function wait.opd_waiters_for_clinic). VN / HN are never logged, printed
// or written anywhere else; no names / CID / address / phone are selected.
// The doctor code is only counted (COUNT DISTINCT) in SQL.
//
// Waiters (listWaiters, verified on HOSxP 2026-11-27): exactly the visits
// the board counts in waitingNow per clinic (same router + waitState), plus
// stale ones (registered > STALE_WAIT_MINUTES ago, otherwise the same
// conditions; flagged stale, NOT in the board counts): mostly visits left
// at a screening point without being closed. Per visit:
//   stage         'doctor' = counted in waitingForDoctor, else 'screening'
//   queue no.     ovst.oqueue (unique per day, filled for every visit)
//   labPending    the visit's lab_pending (header "Lab pending")
//   labPendingSince  the earliest order time of its pending lab orders
//   xrayOrdered   an xray_report of the visit not cancelled (status 4);
//                 HOSxP here keeps every request at status 2 "รออ่านฟิล์ม"
//                 with no examined / report time, so "done" is unknown
//   minutes       since registration / since screening, at the sync time
//                 (HOSxP clock), as the board's longest waits
//
// Definitions (verified with db-cli on HOSxP, 2026-10-29 .. 2026-11-26):
// - Visit: ovst row of the day (vstdate). Registration = vstdate + vsttime
//   (= the OPD-NEW-VISIT step of ovst_service_time, mean difference 0 min).
//   VN = Buddhist-era YYMMDD + time, so a day's VNs are the range
//   [yyMMdd, next day's yyMMdd) — verified for every visit of 2026-10/11;
//   used to range-scan ovst_service_time (index ix_vn).
// - ER: visits with main_dep '011' are left out of the per-clinic board (ER
//   triage, not an OPD queue); they are counted in the visit flow.
// - Off-site: ovst.at_hospital = 'N' (trimmed, exactly upper case). NULL
//   and any other value = in the hospital. E.g. visits opened in
//   the morning for a service given elsewhere in the afternoon.
//   isCounted() is the one rule: ER and off-site visits are in no wait,
//   seen, visits, hourly, segment, step, waiter or origin figure (live or
//   closed day), and they add no clinic to the clinic set. Off-site visits
//   are also left out of the routes and the active doctors
//   (IN_HOSPITAL_SQL). fetchVisits still returns every visit. Off-site ones
//   are only counted: in the flow bucket 'offsite' and, live, as "offsite"
//   of their origin. Visits that staff did not mark can not be told apart:
//   they are never guessed from times. The mark is read as it is now, so a
//   later change reaches a finalized day only through a recount
//   (docs/opd-history.md).
// - Steps (ovst_service_time.ovst_service_time_type_code):
//     OPD-NEW-VISIT  registration (depcode 023 medical records / 060 insurance / PCU)
//     OPD-SCREEN     screening, vital signs (061 general, 062 NCD, 020 psych, ...)
//     OPD-DOCTOR     doctor exam room screen opened (begin) / closed (end)
//   Rows are written in real time (update_datetime - begin: a few minutes).
// - Clinic = depcode where doctor exams happen: every depcode with an
//   OPD-DOCTOR row in the last ROUTE_DAYS days minus NON_DOCTOR_DEPS
//   (physiotherapy 027 and the screening points also use the OPD-DOCTOR
//   screen; ER / IPD are not OPD clinics).
// - Doctor exam start = earliest OPD-DOCTOR begin of the visit at a clinic.
//   Wait = doctor exam start - registration (negative -> 0). Waits above
//   MAX_WAIT_MINUTES (screen opened on a later day) are kept out of the
//   statistics but the visit still counts as seen.
// - Route: department -> the clinic where most of its visits saw a doctor
//   in the last ROUTE_DAYS days, only when >= ROUTE_MIN_SHARE of its visits
//   saw a doctor at all (061 -> 001, 062 -> 047, 020 -> 064, 032 -> 030 ...;
//   lab-only 007, dental 008, eye 018 have none: those visits normally
//   never see a doctor).
//   Counted in pieces of ROUTE_PIECE_DAYS days that are added up here, so
//   one query never covers more than a few days. Any error or limit
//   discards all pieces: partial routes are never returned.
// - Query shape of fetchRoutes and fetchVisits (2026-12-01 MariaDB once
//   materialised a derived table of 28 days of OPD-DOCTOR rows instead of
//   the usual LATERAL plan): no derived tables. Every visit looks up its own
//   rows with a correlated subquery whose WHERE has ONLY t.vn = o.vn; the
//   other conditions are inside a CASE, so the optimizer has no other
//   index condition to choose and nothing to materialise. A missing vn
//   index is caught by the plan check (lib/plan-check.mjs, EXPLAIN only)
//   that runs before the route pieces and before each day of the backfill.
//   The server's statement limit (scripts/lib/hosxp.mjs) stops anything
//   else.
// - Merged clinics (db/014 opd_clinic_config.merge_into, e.g. two small
//   clinics counted in a large exam room): a rule from -> to makes clinic
//   `from` a part of `to` everywhere, applied in ONE place, right after
//   reading HOSxP (mergeDep): the doctor exam clinic (docDep) and cur_dep
//   of every visit (fetchVisits), the doctor clinic of the route counts
//   (fetchRoutes: the share of a department is computed after the merge)
//   and the active doctors (fetchDoctorsActive: the counts are added up, so
//   a doctor who worked in both is counted twice). main_dep is NOT changed:
//   it stays the origin and the route source. Rules come from PostgreSQL at
//   the start of every run (checkMergeRules). One level only: a rule is
//   ignored, counted and logged (MERGE_RULES_IGNORED) when its target is
//   not a kskdepartment code, is a non-doctor point, is hidden (visible =
//   false: its visits would vanish), is itself merged (chains and cycles:
//   every rule of a chain or cycle whose target is merged), or is the
//   clinic itself. The web app hides a clinic with merge_into set whether
//   the rule is used or not, so an ignored rule hides its clinic.
//   Counts only change from then on: stored days keep what they had.
// - Route needs >= ROUTE_MIN_VISITS visits in the window (odd one-off
//   main_dep codes get none). Queue clinic = a clinic that is the target of
//   some route.
// - Clinic of a visit not seen yet: live = cur_dep if it is a queue clinic,
//   else route(cur_dep), else route(main_dep); closed day = route(main_dep)
//   (cur_dep is 999 home by then). None -> not on the board.
// - Waiting now: today, a clinic, no doctor exam start, not admitted
//   (ovst.an empty), cur_dep not in DONE_DEPS (pharmacy / cashier / home /
//   IPD / ER: left the doctor queue without an OPD-DOCTOR row), registered
//   <= STALE_WAIT_MINUTES ago (older = stale: left or screen never opened;
//   only 4 of 2566 NCD visits in 4 weeks waited longer than 8 h).
//   waitingForDoctor = waiting and (screened, or cur_dep = the clinic).
// - Seen last hour = doctor exam starts in the last 60 min (HOSxP clock);
//   doctors active = distinct ovst_service_time.doctor with an OPD-DOCTOR
//   row at the clinic in the last 60 min.
// - estimatedWaitMinutes = ceil(waitingNow * 60 / seenLastHour), capped at
//   STALE_WAIT_MINUTES: time to clear the current queue at the pace of the
//   last hour (all doctors together); null when nobody was seen in the
//   last hour (no doctor working now = unknown). The board derives the
//   same estimate from waitingForDoctor too (wait after screening).
//
// Wait segments (the way auditors measure them; verified on HOSxP
// 2026-11-20 .. 2026-11-27, docs/api.md "Wait segments"):
//   screen time   the LATEST OPD-SCREEN service_begin_datetime at or before
//                 the doctor exam start (not seen yet: the latest one). The
//                 opdscreen table is no use: begintime / endtime / outtime
//                 are empty in every row, update_datetime is the last edit.
//                 Screening takes a median 3 min (begin -> end). Only its
//                 begin is used here; for its end see "Service steps".
//   doctor time   the first OPD-DOCTOR row at a clinic (as above): begin =
//                 exam start, end = exam screen closed (median 1-4 min
//                 later; missing end -> begin).
//   medicine      the earliest rx_dispenser_detail.rx_dispenser_datetime
//                 of rx_dispenser_type_id 4 "ผู้จ่ายยา" (pharmacist who
//                 handed the drugs over, depcode 013). Types 1 (prescription
//                 keyed in at the pharmacy) / 2 (prepared) / 3 (checked) are
//                 earlier steps. The visit is mostly sent home in the same
//                 minute (opd_dep_queue 999). rx_operator.pay / call_time,
//                 ovst_rx_queue, rx_queue_dispense, ovst_queue_server_* and
//                 opitemrece_pay are empty here.
//   screenToDoctor = doctor exam start - screen time (seen visits)
//   doctorToRx     = medicine - doctor exam end (seen visits with a drug
//                    item: opitemrece JOIN drugitems)
//   Negative or > SEGMENT_MAX_MINUTES values are left out of the statistics
//   and counted (screenExcluded / rxExcluded).
//   longestScreenWait = longest (now - screen time) among the visits
//   waiting now that were screened (<= STALE_WAIT_MINUTES), null if none.
//
// Service steps (the hospital's six-line form, wait.opd_daily db/011;
// checked on HOSxP 2026-11). Six times of a seen visit:
//   reg       registration
//   scrBegin  the screen time above
//   scrEnd    service_end_datetime of that SAME row (several rows with that
//             begin: the highest ovst_service_time_id). In November 2026 it
//             was after the doctor exam start in only 7 of 6496 visits, so
//             the older note here that it is often re-saved after the
//             doctor does not hold for this row in that month. Other
//             OPD-SCREEN rows and other months were not checked.
//   docBegin, docEnd  the doctor time above, but without an end the visit
//             does not qualify (no fallback to the begin)
//   rx        medicine handed over (above); a drug item is not required
// waitScreen = scrBegin - reg, screen = scrEnd - scrBegin, waitDoctor =
// docBegin - scrEnd, doctor = docEnd - docBegin, waitRx = rx - docEnd;
// total = rx - reg = their sum.
// A visit qualifies when all six times exist, none is before the previous
// one, and each step is <= SEGMENT_MAX_MINUTES (unrounded). The total has
// no limit of its own. All steps use the same visits: about half of those
// seen in November 2026 (none without drugs or without screening).
// No-lab total (db/017): of the same qualifying visits, those WITHOUT a lab
// order, i.e. no lab_head row with their vn and item_count > 0 (any
// department, time or state; has_lab, one lookup through the lab_head index
// on vn). Since db/019 the empty "master" orders (item_count 0, header "Lab
// pending") no longer count; on 2026-12-01 .. 04 this changed no count.
// nolabN = their number, nolabSec = the sum of their totals (seconds), so
// nolabN <= n always. Orders are not filtered by state: rejection
// (lab_perform_status_id 3, lab_head_reject_type) was not used on any day
// checked (2025-10 .. 2026-12), a deleted order has no row, and an order
// whose specimen was never received (a few % of the orders) still counts.
// Provincial groups (db/019, /opd/history "แบบจังหวัด", grouped like the
// provincial dashboard datacenter.plkhealth.go.th/opd-wait): the same seen
// visits and the same qualifying steps, for the whole hospital (all
// clinics, also hidden or merged ones; not split by clinic), by
//   period    AM when vsttime < 12:00:00 (MORNING_END_HOUR), else PM
//   appt      ovst.ovstist = '02' (APPOINTMENT_OVSTIST, "นัด"); any other
//             value or NULL = walk-in ("มาเอง")
//   lab       has_lab above (a lab_head row of the vn with item_count > 0)
//   xray      an xray_report row of the vn with xray_status_id <> 4 (not
//             cancelled; the waiter list's xrayOrdered rule)
//   special   an opitemrece row of the vn with income '09' (SPECIAL_INCOME,
//             ตรวจพิเศษ)
// One lookup per visit for xray and special too (indexes on vn). The
// provincial "LX" = lab OR xray OR special: the flags are stored apart so
// the page can combine them. Per group: seen, and n + the five step sums of
// the qualifying visits. aggregateGroups; at most 32 groups a day.
// Per-clinic groups (db/021, /opd/history "แยกตามแผนก" filters ทั้งวัน / เช้า /
// บ่าย x ทั้งหมด / นัด / นัด + LX / มาเอง / มาเอง + LX): the same groups,
// counted by aggregateDay in the SAME pass and with the SAME clinic as the
// clinic's steps (docDep after the merge rules, seen visits only), so the
// groups of a clinic add up to its seen and its steps exactly, and the
// groups with lab = false add up to its no-lab total (nolabN / nolabSec).
// emptyAgg().groups; clinicGroupsOf; at most 32 groups per clinic and day.
// The hospital-wide groups above are the sum of the per-clinic groups of
// the clinics with a row (a visit seen at a clinic outside clinicSet is in
// neither).
// Caveats: waitScreen includes everything before screening (possibly
// fasting lab). doctor is the first doctor record only: 302 of 4260 visits
// had a later one that ended before rx (about 56 min later on average),
// and for those waitRx includes the time until then.
//
// Lab pending (db/018, the hospital's definition "รอผลแลป"; verified with
// db-cli on HOSxP 2026-12-01 .. 2026-12-08; since db/020 in-house orders
// only): a visit waits for a lab result when at least one lab_head row with
// its vn is pending:
//   in-house (db/020)        not one of LAB_EXCLUDED_FORM_IDS: form_id 3
//                            "08 - EXTERNAL LAB" (sent out, results after
//                            days) and 22 "LAB รายงานผลเอง" (results keyed
//                            in by the requesting point, about 0 min). The
//                            ids match those names in every order of
//                            2025-10 .. 2026-12 (db-cli); form_id NULL
//                            (e.g. "CHECKUP-LAB") counts as in-house.
//   item_count > 0           the order has items. HOSxP keeps an empty
//                            "master" order (form "00 - LAB ...", item_count
//                            0, no lab_order rows) that its split orders
//                            link to (link_lab_order_number); it is never
//                            confirmed, so without this rule many visits
//                            with a lab would wait for it forever.
//                            item_count = 0 exactly when there is no
//                            lab_order row (every order of the days checked).
//   confirm_report <> 'Y'    the report is not confirmed (NULL = not). The
//                            report date is set with the confirmation
//                            (very rare exceptions); lab_perform_status_id
//                            lags behind (some confirmed orders still have
//                            1 "รอผล"), so it is not used for this.
//   not rejected             lab_perform_status_id <> 3 (not used on the
//                            days checked).
// One order is enough ("partial": some orders of the visit reported, others
// not, counts as pending). A specimen not received yet counts as pending.
// labPendingSince = the earliest TIMESTAMP(order_date, order_time) of the
// pending orders (null when unknown); labPendingReceived = the earliest
// TIMESTAMP(receive_date, receive_time) of the pending orders (db/020; null:
// no specimen of them received yet = "ยังไม่ได้รับสิ่งส่งตรวจ", else "แลปกำลังทำ"). lab_pending is read with every visit
// (one lookup per visit through the lab_head index on vn, like has_lab) and
// used only live:
//   labWaiting       of the board's waitingForDoctor, those with a pending
//                    lab (opd_state.lab_waiting)
//   longestScreenWaitLab  a visit with the clinic's longestScreenWait has a
//                    pending lab (on a tie: any of them); null when
//                    longestScreenWait is null
//   waiter rows      labPending / labPendingSince / labReceivedAt (opd_waiter,
//                    RESTRICTED)
//   lab split (db/020, of labWaiting): labNotReceived (no pending specimen
//                    received) + labInLab (received, no confirmed report) =
//                    labWaiting; labSinceSum / labSinceN = whole minutes now -
//                    labPendingSince (from the registration when the order is
//                    earlier; none was on 2026-12-01 .. 08) over the
//                    labWaiting visits with an order time, labLongest = their
//                    maximum (null without any)
//
// Lab and X-ray turnaround (db/020 opd_daily_lab, /opd/history "เวลาแลป";
// verified with db-cli on HOSxP 2026-12-01 .. 2026-12-08). Read with the
// same lookups as above (lp and xr), so no other table is read. Per counted
// visit (not ER, not off-site, with a registration time; seen by a doctor or
// not), over its in-house lab orders with items, not rejected:
//   labOrder     MIN order time            labReceive  MIN receive time
//   labReport    MAX report time of the orders with confirm_report = 'Y'
//                (report_date + report_time; report_lock_datetime is an
//                automatic lock about 15 min later and is NOT used)
//   collect = labReceive - labOrder  ("รอเจาะ/รอรับสิ่งส่งตรวจ")
//   process = labReport - labReceive ("แลปดำเนินการ")
//   total   = labReport - labOrder   ("รวม สั่ง→ได้ผล")
// A missing time leaves the segment out (not counted); a negative one or one
// above SEGMENT_MAX_MINUTES is dropped and counted (dropped). Visits whose
// reports are all pending are in labVisits but not in process / total.
// Per visit, not per order: with several orders the visit waits for the
// last report, so its total is longer than that of the median order.
// X-ray (xray_report, not cancelled): HOSxP here fills only request_date /
// request_time and accept_date / accept_time (report, examined and PACS
// times are empty), so only request -> accept is measured: MIN request ->
// MAX accept of the visit. "accept" is when HOSxP marks the request as
// accepted; whether that is the exam itself is not confirmed, and there is
// no result time. Pending requests had accept_time NULL only for minutes
// (checked live on 2026-12-09), so no live X-ray figure is kept.
// aggregateLab: per (period, appt) as groupOf, at most 4 rows a day.
//
// Origins (RESTRICTED, db/012; contract: src/lib/opd/origin-types.ts):
// aggregateDay also splits every clinic by ovst.main_dep, in the same pass
// over the same visits (emptyOrigin), so the origins of a clinic add up to it.
//   origin        main_dep as HOSxP holds it when the day is read. Whether
//                 HOSxP changes it during or after a visit is unconfirmed:
//                 a later read (next sync, finalizing, --resteps) can move
//                 visits to another origin. '' = empty, or not 1-3 letters
//                 / digits (the format of a depcode); any other value, e.g.
//                 a malformed "05", stays as it is.
//   waitingScreen / waitingDoctor (live)  the board's waitingNow, split into
//                 not forDoctor / forDoctor (waitState), so stale visits
//                 are in neither. Whole minutes, 0..480, as on the board
//                 and in the waiter list (rounded first, then compared):
//                   screen  now - registration
//                   doctor  now - scrMs (header "Wait segments"), a
//                           negative value = 0; now - registration when
//                           there is no scrMs, or when it is more than
//                           STALE_WAIT_MINUTES ago (then it is before the
//                           registration: not a screening of this visit)
//                 over180 = more than LONG_WAIT_MINUTES: 180 is not over,
//                 181 is. 480 min after registration a visit still waits,
//                 at 481 it is stale.
//   seen          the clinic's seen
//   regToScreen   scrMs - registration of seen visits; screenToDoctor =
//                 the board's. Rounded minutes; a visit without scrMs or
//                 with a value < 0 or > SEGMENT_MAX_MINUTES is left out
//                 (also of n).
//   leftWithoutDoctor (live)  not ER, not seen, not admitted, cur_dep 013 /
//                 014 / 999, at routeOf(main_dep); no route = not counted.
//                 No time limit. Like every figure above it needs a
//                 registration time.
//   offsite (live)  the visits of the flow bucket 'offsite' (so not ER or
//                 admitted) at routeOf(main_dep); no route = not counted.
//                 They are in no other figure, not even in `visits`.
//   steps         header "Service steps"
//
// Visit flow (classifyFlow, verified on HOSxP 2026-11-24 .. 2026-11-27):
// EVERY ovst row of the day (ER included) = COUNT(*) FROM ovst WHERE
// vstdate = d, the bkh-kpi "visit ผู้ป่วยนอก" number, goes into exactly ONE
// bucket, first match wins:
//   admit         ovst.an set, or cur_dep 010 (IPD)
//   er            main_dep 011 or cur_dep 011 (ER visit, whatever its state)
//   offsite       marked as off-site (header "Off-site"), whatever its state
//   done          cur_dep 999 (sent home)
//   pharmacy      cur_dep 013 pharmacy / 014 cashier. A visit stays here
//                 until staff send it home, also after the drugs were
//                 handed over (rx_dispenser_detail type 4, wait segments).
//   screening     the board's waitingNow minus waitingForDoctor (not seen,
//                 not screened, not in front of the clinic room)
//   doctor        the board's waitingForDoctor (not seen, screened or at the
//                 clinic room); includes those sent to lab / X-ray before the
//                 doctor (they come back to the same queue)
//   after_doctor  doctor exam recorded and cur_dep still at an OPD point
//                 (clinic room / screening point / registration): waiting
//                 for lab results, an appointment, papers ...
//   lab           cur_dep 007 lab / 006 X-ray (mostly lab-only visits:
//                 main_dep 007, no screening, no doctor, ~30 % of a day)
//   services      cur_dep at any other department: dental 008/057/066,
//                 eye 018, physio 027, Thai medicine 029, special clinics
//                 without a doctor queue ...
//   other         the rest: not seen and at an OPD point but stale (> 8 h)
//                 or with no route, or cur_dep empty
// OPD point = a queue clinic (route target), a route source department, or
// registration (023 medical records / 060 insurance).

import { SyncError } from "./hosxp.mjs";
import { planProblem, routePlan, VISITS_PLAN } from "./plan-check.mjs";

export const ROUTE_DAYS = 28;
/** Days per route query (a divisor of ROUTE_DAYS). */
export const ROUTE_PIECE_DAYS = 4;
if (ROUTE_DAYS % ROUTE_PIECE_DAYS !== 0) throw new Error("ROUTE_PIECE_DAYS must divide ROUTE_DAYS");
export const ROUTE_MIN_SHARE = 0.5;
export const ROUTE_MIN_VISITS = 5;
export const STALE_WAIT_MINUTES = 480;
export const MAX_WAIT_MINUTES = 720;
/**
 * Default time limit of one route refresh (all pieces and their plan
 * checks). A soft limit, checked after each query: a single query is
 * stopped by the server's statement limit. Normal refreshes took
 * 0.6-0.9 s in all on the live server (2026-12).
 */
export const ROUTES_MAX_MS = 15_000;
/** Segment waits above this (or negative) are impossible / stale: excluded and counted. */
export const SEGMENT_MAX_MINUTES = 480;
/** Origins: waits above this are over180 (ORIGIN_LONG_WAIT_MINUTES in src/lib/opd/origin-types.ts). */
export const LONG_WAIT_MINUTES = 180;
/** Service steps in order (header "Service steps"; SERVICE_STEPS in src/lib/opd/history-types.ts). */
export const STEP_KEYS = ["waitScreen", "screen", "waitDoctor", "doctor", "waitRx"];
/** rx_dispenser_type_id of the pharmacist who handed the drugs over (ผู้จ่ายยา). */
export const RX_DISPENSE_TYPE = 4;
/** Provincial groups (header "Service steps"): ovst.ovstist of an appointment ("นัด"). */
export const APPOINTMENT_OVSTIST = "02";
/** Provincial groups: opitemrece.income of special examinations (ตรวจพิเศษ). */
export const SPECIAL_INCOME = "09";
/**
 * lab_head.form_id of the forms that are not the hospital's own lab (header
 * "Lab pending"): 3 = "08 - EXTERNAL LAB", 22 = "LAB รายงานผลเอง".
 */
export const LAB_EXCLUDED_FORM_IDS = [3, 22];
/** Provincial groups: registered before this Bangkok hour = AM (vsttime < 12:00:00). */
export const MORNING_END_HOUR = 12;
export const ER_DEP = "011";
/** Departments that are not doctor-exam clinics even with OPD-DOCTOR rows. */
export const NON_DOCTOR_DEPS = [
  "006", // X-ray
  "007", // lab
  "010", // IPD
  "011", // ER
  "013", // pharmacy
  "014", // cashier
  "020", // psych screening point
  "023", // medical records
  "027", // physiotherapy
  "060", // insurance
  "061", // general screening point
  "062", // NCD screening point
  "999", // home
];
/** cur_dep values that mean the visit left the doctor queue. */
export const DONE_DEPS = new Set(["010", "011", "013", "014", "999"]);
export const IPD_DEP = "010";
export const HOME_DEP = "999";
export const PHARMACY_DEPS = new Set(["013", "014"]);
export const REGISTRATION_DEPS = ["023", "060"];
export const LAB_DEPS = new Set(["006", "007"]);
/** Visit-flow buckets in display order (src/lib/opd/flow.ts); also the CHECK list of db/013. */
export const FLOW_BUCKETS = [
  "screening", "doctor", "after_doctor", "lab", "services", "pharmacy", "done", "er", "admit", "offsite", "other",
];

const NON_DOCTOR_CSV = NON_DOCTOR_DEPS.join(",");
/**
 * Not off-site (header "Off-site"), for `ovst o`. NULL, also from a LEFT
 * JOIN without a match, is in the hospital. BINARY: the column's collation
 * may ignore case, and only an upper-case N is off-site.
 */
const IN_HOSPITAL_SQL = "COALESCE(o.at_hospital, '') <> BINARY 'N'";
const num = (v) => Number(v ?? 0);
const code = (v) => (v === null || v === undefined ? "" : String(v).trim());

/** No merged clinics. */
export const NO_MERGE = new Map();
/** A clinic code after the merge rules (header "Merged clinics"); "" stays "". */
export const mergeDep = (merge, dep) => (dep && merge.has(dep) ? merge.get(dep) : dep);

/**
 * rules: [{ from, to, toHidden }] from opd_clinic_config (readMergeRules); names: fetchDepartmentNames().
 * -> { merge: Map from -> to, ignored: number of rules left out }
 */
export function checkMergeRules(rules, names) {
  const ok = /^[0-9A-Za-z]{1,3}$/;
  const sources = new Set(rules.map((r) => r.from));
  const merge = new Map();
  let ignored = 0;
  for (const { from, to, toHidden } of rules) {
    const valid =
      ok.test(from ?? "") && ok.test(to ?? "") && from !== to && names.has(to) && !toHidden &&
      !NON_DOCTOR_DEPS.includes(to) && !NON_DOCTOR_DEPS.includes(from) && !sources.has(to);
    if (valid) merge.set(from, to);
    else ignored += 1;
  }
  return { merge, ignored };
}

/** "YYYY-MM-DD" -> VN prefix (Buddhist-era yyMMdd). */
export function vnPrefix(date) {
  const [y, m, d] = date.split("-").map(Number);
  return `${String((y + 543) % 100).padStart(2, "0")}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}`;
}

/** "YYYY-MM-DD" + n days. */
export function addDays(date, n) {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** HOSxP local "YYYY-MM-DD HH:MM:SS" (+07) -> epoch ms. */
export function hisMs(s) {
  return new Date(`${String(s).replace(" ", "T")}+07:00`).getTime();
}

/** kskdepartment names without the leading "NNN-" (all departments). */
export async function fetchDepartmentNames(his) {
  const rows = await his.query("SELECT depcode, department FROM kskdepartment");
  const out = new Map();
  for (const r of rows) {
    const c = code(r.depcode);
    if (!c) continue;
    const name = String(r.department ?? "").trim().replace(/^\d{2,3}\s*-\s*/, "");
    out.set(c, name || `แผนก ${c}`);
  }
  return out;
}

// First OPD-DOCTOR row of the visit at a clinic, as "depcode|begin|end"
// (end '' when missing), or NULL: by begin, then id. Only for a vn in
// [lo, hi) (one day). Datetimes contain no '#' or '|', depcodes neither.
const FIRST_DOCTOR = `CASE WHEN o.vn >= :lo AND o.vn < :hi THEN
           (SELECT SUBSTRING_INDEX(GROUP_CONCAT(
                     CASE WHEN t.ovst_service_time_type_code = 'OPD-DOCTOR'
                           AND t.service_begin_datetime IS NOT NULL
                           AND NOT FIND_IN_SET(t.depcode, :nonDoctor)
                          THEN CONCAT(t.depcode, '|', t.service_begin_datetime, '|', COALESCE(t.service_end_datetime, '')) END
                     ORDER BY t.service_begin_datetime, t.ovst_service_time_id SEPARATOR '#'), '#', 1)
              FROM ovst_service_time t
             WHERE t.vn = o.vn)
         END`;
// An in-house lab order with items, not rejected (header "Lab pending"), for `lab_head lp`.
const LAB_INHOUSE = `COALESCE(lp.item_count, 0) > 0 AND NOT FIND_IN_SET(COALESCE(lp.form_id, 0), :labExcluded)
                     AND COALESCE(lp.lab_perform_status_id, 0) <> 3`;
// A pending lab order (header "Lab pending").
const LAB_PENDING = `${LAB_INHOUSE} AND COALESCE(lp.confirm_report, '') <> 'Y'`;
const LAB_ORDER_AT = "TIMESTAMP(lp.order_date, lp.order_time)";
const LAB_RECEIVE_AT = "TIMESTAMP(lp.receive_date, lp.receive_time)";
// "pending|pendingSince|pendingReceived|order|receive|report" (headers "Lab
// pending" and "Lab and X-ray turnaround"; '' for an unknown time), pending
// "1" or "0"; NULL without any lab order. Like the other lookups, the WHERE
// has only lp.vn = o.vn; the conditions are inside the CASE.
const LAB_STATE = `(SELECT CONCAT(MAX(CASE WHEN ${LAB_PENDING} THEN 1 ELSE 0 END), '|',
                     COALESCE(MIN(CASE WHEN ${LAB_PENDING} THEN ${LAB_ORDER_AT} END), ''), '|',
                     COALESCE(MIN(CASE WHEN ${LAB_PENDING} THEN ${LAB_RECEIVE_AT} END), ''), '|',
                     COALESCE(MIN(CASE WHEN ${LAB_INHOUSE} THEN ${LAB_ORDER_AT} END), ''), '|',
                     COALESCE(MIN(CASE WHEN ${LAB_INHOUSE} THEN ${LAB_RECEIVE_AT} END), ''), '|',
                     COALESCE(MAX(CASE WHEN ${LAB_INHOUSE} AND lp.confirm_report = 'Y'
                                       THEN TIMESTAMP(lp.report_date, lp.report_time) END), ''))
               FROM lab_head lp
              WHERE lp.vn = o.vn)`;
// A non-cancelled X-ray request, for `xray_report xr` (header "Service steps").
const XRAY_OK = "COALESCE(xr.xray_status_id, 0) <> 4";
// "ordered|earliest request|latest accept" (header "Lab and X-ray
// turnaround"), ordered "1" or "0"; NULL without any request.
const XRAY_STATE = `(SELECT CONCAT(MAX(CASE WHEN ${XRAY_OK} THEN 1 ELSE 0 END), '|',
                     COALESCE(MIN(CASE WHEN ${XRAY_OK} THEN TIMESTAMP(xr.request_date, xr.request_time) END), ''), '|',
                     COALESCE(MAX(CASE WHEN ${XRAY_OK} THEN TIMESTAMP(xr.accept_date, xr.accept_time) END), ''))
               FROM xray_report xr
              WHERE xr.vn = o.vn)`;
// its begin as DATETIME (NULL without a doctor exam)
const FIRST_DOCTOR_BEGIN = `CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(${FIRST_DOCTOR}, '|', 2), '|', -1) AS DATETIME(6))`;

// One row per visit (main_dep, first doctor clinic or NULL; no ids), header
// "Route". The vn range is that of the whole window: a visit outside it
// counts as not seen. Cutting the list at group_concat_max_len never
// affects its first value.
const ROUTE_SQL = `
  SELECT o.main_dep,
         CASE WHEN o.vn >= :lo AND o.vn < :hi THEN
           (SELECT SUBSTRING_INDEX(GROUP_CONCAT(
                     CASE WHEN t.ovst_service_time_type_code = 'OPD-DOCTOR'
                           AND t.service_begin_datetime IS NOT NULL
                           AND NOT FIND_IN_SET(t.depcode, :nonDoctor)
                          THEN t.depcode END
                     ORDER BY t.service_begin_datetime, t.ovst_service_time_id), ',', 1)
              FROM ovst_service_time t
             WHERE t.vn = o.vn)
         END AS doc_dep
    FROM ovst o
   WHERE o.vstdate >= :from AND o.vstdate < :to
     AND (o.main_dep IS NULL OR o.main_dep <> :er)
     AND ${IN_HOSPITAL_SQL}`;

/** Parameters of ROUTE_SQL for each piece of the ROUTE_DAYS days before `today`. */
export function routePieces(today) {
  const start = addDays(today, -ROUTE_DAYS);
  const pieces = [];
  for (let from = start; from < today; from = addDays(from, ROUTE_PIECE_DAYS)) {
    pieces.push({
      from,
      to: addDays(from, ROUTE_PIECE_DAYS) < today ? addDays(from, ROUTE_PIECE_DAYS) : today,
      lo: vnPrefix(start),
      hi: vnPrefix(today),
      nonDoctor: NON_DOCTOR_CSV,
      er: ER_DEP,
    });
  }
  return pieces;
}

/** EXPLAIN only (nothing is read): throws SyncError HIS_PLAN_* unless the plan is an expected one. */
async function checkPlan(his, sql, params, expected) {
  const problem = planProblem(await his.query(`EXPLAIN ${sql}`, params), expected);
  if (problem) throw new SyncError(`HIS_PLAN_${problem}`, "query plan refused");
}

/** Checks the plans of all route queries of fetchRoutes(his, today). */
export async function checkRoutePlans(his, today) {
  for (const piece of routePieces(today)) await checkPlan(his, ROUTE_SQL, piece, routePlan(ROUTE_PIECE_DAYS));
}

/** Checks the plan of fetchVisits(his, date). */
export async function checkVisitsPlan(his, date) {
  await checkPlan(his, VISITS_SQL, visitsParams(date), VISITS_PLAN);
}

/**
 * Clinics + routes from the ROUTE_DAYS days before `today`, or an error:
 * a refused plan (checked before anything is read), a failed piece, or
 * HIS_ROUTES_SLOW when it takes more than maxMs, also when all pieces
 * succeeded. Never a part of the window.
 * -> { clinics: Map<code, firstDoctorVisits>, routes: [{ fromDep, clinicCode, visits, share }] }
 */
export async function fetchRoutes(his, today, { maxMs = ROUTES_MAX_MS, clock = () => performance.now(), merge = NO_MERGE } = {}) {
  const start = clock();
  const checkTime = () => {
    if (clock() - start > maxMs) throw new SyncError("HIS_ROUTES_SLOW", "route queries took too long", { heavy: true });
  };
  await checkRoutePlans(his, today);
  checkTime();
  const counts = new Map(); // "main_dep|doc_dep" -> { dep, doc, n }
  for (const piece of routePieces(today)) {
    for (const r of await his.query(ROUTE_SQL, piece)) {
      const dep = code(r.main_dep);
      const doc = mergeDep(merge, code(r.doc_dep));
      const key = `${dep}|${doc}`;
      const c = counts.get(key);
      if (c) c.n += 1;
      else counts.set(key, { dep, doc, n: 1 });
    }
    checkTime();
  }
  const clinics = new Map();
  const byDep = new Map(); // main_dep -> { visits, seen, top: Map<clinic, n> }
  for (const { dep, doc, n } of counts.values()) {
    if (doc) clinics.set(doc, (clinics.get(doc) ?? 0) + n);
    if (!dep) continue;
    const e = byDep.get(dep) ?? { visits: 0, seen: 0, top: new Map() };
    e.visits += n;
    if (doc) {
      e.seen += n;
      e.top.set(doc, (e.top.get(doc) ?? 0) + n);
    }
    byDep.set(dep, e);
  }
  const routes = [];
  for (const [dep, e] of byDep) {
    if (e.visits < ROUTE_MIN_VISITS || e.seen / e.visits < ROUTE_MIN_SHARE) continue;
    const [best] = [...e.top].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    routes.push({ fromDep: dep, clinicCode: best[0], visits: e.visits, share: Math.round((e.seen / e.visits) * 10_000) / 10_000 });
  }
  routes.sort((a, b) => a.fromDep.localeCompare(b.fromDep));
  return { clinics, routes };
}

const VISITS_SQL = `SELECT o.vn, TIMESTAMP(o.vstdate, o.vsttime) AS reg_at, o.main_dep, o.cur_dep, o.at_hospital,
            (o.an IS NOT NULL AND o.an <> '') AS admitted,
            EXISTS (SELECT 1 FROM ovst_service_time s
                     WHERE s.vn = o.vn AND s.ovst_service_time_type_code = 'OPD-SCREEN') AS screened,
            ${FIRST_DOCTOR} AS doc_first,
            (SELECT MAX(s.service_begin_datetime) FROM ovst_service_time s
              WHERE s.vn = o.vn AND s.ovst_service_time_type_code = 'OPD-SCREEN'
                AND (${FIRST_DOCTOR_BEGIN} IS NULL OR s.service_begin_datetime <= ${FIRST_DOCTOR_BEGIN})) AS scr_at,
            (SELECT SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(s.service_end_datetime, '')
                      ORDER BY s.service_begin_datetime DESC, s.ovst_service_time_id DESC), ',', 1)
               FROM ovst_service_time s
              WHERE s.vn = o.vn AND s.ovst_service_time_type_code = 'OPD-SCREEN'
                AND s.service_begin_datetime <= ${FIRST_DOCTOR_BEGIN}) AS scr_end,
            (SELECT MIN(x.rx_dispenser_datetime) FROM rx_dispenser_detail x
              WHERE x.vn = o.vn AND x.rx_dispenser_type_id = :rxType) AS rx_at,
            EXISTS (SELECT 1 FROM opitemrece r JOIN drugitems di ON di.icode = r.icode
                     WHERE r.vn = o.vn) AS has_rx,
            EXISTS (SELECT 1 FROM lab_head lb WHERE lb.vn = o.vn AND lb.item_count > 0) AS has_lab,
            ${LAB_STATE} AS lab_state,
            o.ovstist,
            ${XRAY_STATE} AS xray_state,
            EXISTS (SELECT 1 FROM opitemrece sp WHERE sp.vn = o.vn AND sp.income = :specialIncome) AS has_special
       FROM ovst o
      WHERE o.vstdate = :d`;
const visitsParams = (date) => ({
  d: date,
  lo: vnPrefix(date),
  hi: vnPrefix(addDays(date, 1)),
  nonDoctor: NON_DOCTOR_CSV,
  rxType: RX_DISPENSE_TYPE,
  specialIncome: SPECIAL_INCOME,
  labExcluded: LAB_EXCLUDED_FORM_IDS.join(","),
});

/** "a|b|c" of a lookup -> its parts ([] for NULL). */
const parts = (v) => (v === null || v === undefined ? [] : String(v).split("|"));
/** HOSxP time or '' / undefined -> epoch ms or null. */
const msOrNull = (t) => {
  const ms = t ? hisMs(t) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/**
 * One row per visit of `date` — ALL ovst rows of the day, ER and off-site
 * included (er / offsite = true; isCounted() skips them) — coded fields only:
 * { vn (in-memory join key, never output), regMs, mainDep, curDep, er, offsite, admitted, screened, docDep,
 *   docMs, docEndMs, scrMs, scrEndMs, rxMs, hasRx, hasLab, labPending, labPendingSinceMs,
 *   labPendingReceivedMs, labOrderMs, labReceiveMs, labReportMs, appt, hasXray, xrayRequestMs,
 *   xrayAcceptMs, hasSpecial } (wait segments, service steps, lab pending, turnaround and provincial
 *   groups: see header).
 * scr_end = end of the scr_at row, only for visits with a doctor exam.
 * GROUP_CONCAT instead of ORDER BY ... LIMIT 1: the latter may make the
 * optimizer scan an index in that order instead of using ix_vn. Cutting
 * the list at group_concat_max_len never affects its first value.
 */
export async function fetchVisits(his, date, merge) {
  if (!(merge instanceof Map)) throw new Error("fetchVisits needs the merge rules (NO_MERGE for none)");
  const rows = await his.query(VISITS_SQL, visitsParams(date));
  return rows.map((r) => {
    const [docDep, docAt, docEnd] = r.doc_first === null || r.doc_first === undefined ? [] : String(r.doc_first).split("|");
    const [labFlag, labSince, labRecv, labOrder, labReceive, labReport] = parts(r.lab_state);
    const labPending = labFlag === "1";
    const [xrayFlag, xrayRequest, xrayAccept] = parts(r.xray_state);
    const hasXray = xrayFlag === "1";
    return {
      // join key for fetchWaiterDetails only: never log, print or store it
      vn: code(r.vn),
      regMs: r.reg_at ? hisMs(r.reg_at) : null,
      mainDep: code(r.main_dep),
      curDep: mergeDep(merge, code(r.cur_dep)),
      er: code(r.main_dep) === ER_DEP,
      offsite: code(r.at_hospital) === "N",
      admitted: num(r.admitted) === 1,
      screened: num(r.screened) === 1,
      docDep: mergeDep(merge, code(docDep)) || null,
      docMs: docAt ? hisMs(docAt) : null,
      docEndMs: docEnd ? hisMs(docEnd) : null,
      scrMs: r.scr_at ? hisMs(r.scr_at) : null,
      scrEndMs: r.scr_end ? hisMs(r.scr_end) : null,
      rxMs: r.rx_at ? hisMs(r.rx_at) : null,
      hasRx: num(r.has_rx) === 1,
      hasLab: num(r.has_lab) === 1,
      labPending,
      labPendingSinceMs: labPending ? msOrNull(labSince) : null,
      labPendingReceivedMs: labPending ? msOrNull(labRecv) : null,
      labOrderMs: msOrNull(labOrder),
      labReceiveMs: msOrNull(labReceive),
      labReportMs: msOrNull(labReport),
      appt: code(r.ovstist) === APPOINTMENT_OVSTIST,
      hasXray,
      xrayRequestMs: hasXray ? msOrNull(xrayRequest) : null,
      xrayAcceptMs: hasXray ? msOrNull(xrayAccept) : null,
      hasSpecial: num(r.has_special) === 1,
    };
  });
}

/** COUNT(*) FROM ovst of `date` (check that fetchVisits read every visit). */
export async function fetchVisitCount(his, date) {
  const [r] = await his.query("SELECT COUNT(*) AS n FROM ovst WHERE vstdate = :d", { d: date });
  return num(r?.n);
}

/**
 * Distinct doctors with an OPD-DOCTOR row per clinic in the last 60 min
 * (today's visits, not off-site). LEFT JOIN: rows without an ovst row
 * still count, and ovst is only looked up by vn.
 */
export async function fetchDoctorsActive(his, date, merge = NO_MERGE) {
  const rows = await his.query(
    `SELECT t.depcode, COUNT(DISTINCT t.doctor) AS n
       FROM ovst_service_time t
       LEFT JOIN ovst o ON o.vn = t.vn
      WHERE t.vn >= :lo AND t.vn < :hi
        AND t.ovst_service_time_type_code = 'OPD-DOCTOR'
        AND t.service_begin_datetime >= NOW() - INTERVAL 60 MINUTE
        AND t.doctor IS NOT NULL AND t.doctor <> ''
        AND ${IN_HOSPITAL_SQL}
      GROUP BY t.depcode`,
    { lo: vnPrefix(date), hi: vnPrefix(addDays(date, 1)) },
  );
  const out = new Map();
  for (const r of rows) {
    const dep = mergeDep(merge, code(r.depcode));
    out.set(dep, (out.get(dep) ?? 0) + num(r.n));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Aggregation (pure).
// ---------------------------------------------------------------------------

const round1 = (x) => Math.round(x * 10) / 10;

/** Nearest-rank percentile of a sorted array (null when empty). */
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
}

/** Median (mean of the two middle values for even counts), null when empty. */
export function median(sorted) {
  const n = sorted.length;
  if (n === 0) return null;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

/** avg / median / p90 / within60 over sorted wait minutes. */
export function waitStats(sorted) {
  if (sorted.length === 0) return { avg: null, median: null, p90: null, within60: null };
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    avg: round1(sum / sorted.length),
    median: round1(median(sorted)),
    p90: round1(percentile(sorted, 0.9)),
    within60: round1((sorted.filter((m) => m <= 60).length / sorted.length) * 100),
  };
}

const bkkHour = (ms) => new Date(ms + 7 * 3_600_000).getUTCHours();

/** Counts in the OPD figures: not ER and not off-site (header). The ONE rule; only the flow and "offsite" use the others. */
export function isCounted(v) {
  return !v.er && !v.offsite;
}

/** The first flow buckets, whatever else the visit did: "admit", "er", "offsite", or null (none of them). */
function outsideOpd(v) {
  if (v.admitted || v.curDep === IPD_DEP) return "admit";
  if (v.er || v.curDep === ER_DEP) return "er";
  return v.offsite ? "offsite" : null;
}

/**
 * Per-clinic aggregates of one day.
 *   visits: fetchVisits rows; clinicSet: Set of clinic codes;
 *   route: Map from_dep -> clinic; nowMs: HOSxP now (live) or null (closed day)
 * -> Map clinic -> emptyAgg() shape (see there)
 */
export function aggregateDay(visits, clinicSet, route, nowMs) {
  const out = new Map();
  const get = (c) => {
    let e = out.get(c);
    if (!e) {
      e = emptyAgg();
      out.set(c, e);
    }
    return e;
  };
  const r = router(clinicSet, route);

  for (const v of visits) {
    if (nowMs !== null && outsideOpd(v) === "offsite") {
      const room = r.routeOf(v.mainDep);
      if (room) originOf(get(room), v).offsite += 1;
    }
    // rows without a registration time are not on the board either
    if (!isCounted(v) || v.regMs === null) continue;
    if (isSeen(v, clinicSet)) {
      const e = get(v.docDep);
      e.visits += 1;
      e.seen += 1;
      e.hourly[bkkHour(v.regMs)].arrived += 1;
      const h = e.hourly[bkkHour(v.docMs)];
      h.seen += 1;
      const o = originOf(e, v);
      o.visits += 1;
      o.seen += 1;
      const wait = Math.max(0, Math.round((v.docMs - v.regMs) / 60_000));
      if (wait <= MAX_WAIT_MINUTES) {
        e.waits.push(wait);
        h.waitSum += wait;
        h.waitN += 1;
      }
      // screening -> doctor exam start
      if (v.scrMs !== null) {
        addWait(o.regToScreen, segmentMinutes(v.regMs, v.scrMs));
        const m = segmentMinutes(v.scrMs, v.docMs);
        addWait(o.screenToDoctor, m);
        if (m === null) e.screenExcluded += 1;
        else {
          e.screenWaits.push(m);
          h.screenSum += m;
          h.screenN += 1;
        }
      }
      // doctor exam end -> medicine handed over (visits with a drug item)
      if (v.hasRx) {
        e.seenWithRx += 1;
        if (v.rxMs !== null) {
          const m = segmentMinutes(v.docEndMs ?? v.docMs, v.rxMs);
          if (m === null) e.rxExcluded += 1;
          else e.rxWaits.push(m);
        }
      }
      const steps = serviceSteps(v);
      if (steps) {
        addSteps(e.steps, steps);
        addSteps(o.steps, steps);
      }
      addToGroups(e.groups, v, steps);
      if (nowMs !== null && v.docMs >= nowMs - 3_600_000 && v.docMs <= nowMs + 60_000) e.seenLastHour += 1;
      continue;
    }
    if (nowMs !== null && !v.admitted && (v.curDep === HOME_DEP || PHARMACY_DEPS.has(v.curDep))) {
      const room = r.routeOf(v.mainDep);
      if (room) originOf(get(room), v).leftWithoutDoctor += 1;
    }
    // Not seen (yet). Live: where is the patient now; closed day: where they were headed.
    const clinic = nowMs !== null ? r.liveClinic(v) : r.routeOf(v.mainDep);
    if (!clinic) continue;
    const e = get(clinic);
    e.visits += 1;
    e.hourly[bkkHour(v.regMs)].arrived += 1;
    const o = originOf(e, v);
    o.visits += 1;
    if (nowMs === null) continue;
    const w = waitState(v, clinic, nowMs);
    if (!w) continue;
    e.waitingNow += 1;
    if (w.forDoctor) e.waitingForDoctor += 1;
    if (w.forDoctor && v.labPending) addLabWaiting(e, v, nowMs);
    e.longestWait = Math.max(e.longestWait, w.age);
    if (w.forDoctor) addWaiting(o.waitingDoctor, doctorWaitMinutes(v, w.age, nowMs));
    else addWaiting(o.waitingScreen, w.age);
    if (v.scrMs !== null) {
      const since = Math.round((nowMs - v.scrMs) / 60_000);
      if (since >= 0 && since <= STALE_WAIT_MINUTES) {
        if (e.longestScreenWait === null || since > e.longestScreenWait) {
          e.longestScreenWait = since;
          e.longestScreenWaitLab = v.labPending;
        } else if (since === e.longestScreenWait && v.labPending) e.longestScreenWaitLab = true;
      }
    }
  }
  for (const e of out.values()) {
    e.waits.sort((a, b) => a - b);
    e.screenWaits.sort((a, b) => a - b);
    e.rxWaits.sort((a, b) => a - b);
  }
  return out;
}

/**
 * Empty per-clinic aggregate: { visits, seen, waits (registration -> doctor,
 * sorted), waitingNow, waitingForDoctor, labWaiting (of waitingForDoctor: a
 * pending lab), longestWait, seenLastHour, labNotReceived / labInLab / labSinceSum / labSinceN /
 * labLongest (of labWaiting, header "Lab pending"; labLongest null = none with an order time),
 * screenWaits / rxWaits (segments, sorted), screenExcluded / rxExcluded,
 * seenWithRx, steps (see emptySteps), longestScreenWait (null = nobody
 * screened is waiting), longestScreenWaitLab (header "Lab pending"; null
 * with longestScreenWait null),
 * hourly: 24 x { arrived, seen, waitSum, waitN, screenSum, screenN },
 * origins: Map origin code -> emptyOrigin() (RESTRICTED),
 * groups: Map group key -> { period, appt, lab, xray, special, seen, steps } of the seen visits
 * (header "Service steps", per-clinic groups; clinicGroupsOf) }.
 */
export function emptyAgg() {
  return {
    visits: 0, seen: 0, waits: [], waitingNow: 0, waitingForDoctor: 0, labWaiting: 0, longestWait: 0, seenLastHour: 0,
    labNotReceived: 0, labInLab: 0, labSinceSum: 0, labSinceN: 0, labLongest: null,
    screenWaits: [], screenExcluded: 0, rxWaits: [], rxExcluded: 0, seenWithRx: 0, longestScreenWait: null,
    longestScreenWaitLab: null,
    steps: emptySteps(),
    groups: new Map(),
    hourly: Array.from({ length: 24 }, () => ({ arrived: 0, seen: 0, waitSum: 0, waitN: 0, screenSum: 0, screenN: 0 })),
    origins: new Map(),
  };
}

/** Empty aggregate of one origin of a clinic (header "Origins"); waits are whole minutes. */
export function emptyOrigin() {
  return {
    visits: 0, seen: 0, leftWithoutDoctor: 0, offsite: 0,
    waitingScreen: { count: 0, over180: 0, longest: null },
    waitingDoctor: { count: 0, over180: 0, longest: null },
    regToScreen: { sum: 0, n: 0 },
    screenToDoctor: { sum: 0, n: 0 },
    steps: emptySteps(),
  };
}

/** The origin aggregate of a visit within the aggregate `e` of its clinic. */
function originOf(e, v) {
  const origin = /^[0-9A-Za-z]{1,3}$/.test(v.mainDep) ? v.mainDep : "";
  let o = e.origins.get(origin);
  if (!o) {
    o = emptyOrigin();
    e.origins.set(origin, o);
  }
  return o;
}

/** Counts a visit of waitingForDoctor with a pending lab (header "Lab pending"). */
function addLabWaiting(e, v, nowMs) {
  e.labWaiting += 1;
  if (v.labPendingReceivedMs === null || v.labPendingReceivedMs === undefined) e.labNotReceived += 1;
  else e.labInLab += 1;
  if (v.labPendingSinceMs === null || v.labPendingSinceMs === undefined) return;
  const from = v.regMs !== null && v.labPendingSinceMs < v.regMs ? v.regMs : v.labPendingSinceMs;
  const m = Math.max(0, Math.round((nowMs - from) / 60_000));
  e.labSinceSum += m;
  e.labSinceN += 1;
  e.labLongest = Math.max(e.labLongest ?? 0, m);
}

/** Adds a completed wait; null (left out) changes nothing. */
function addWait(total, minutes) {
  if (minutes === null) return;
  total.sum += minutes;
  total.n += 1;
}

/** Adds a visit that is waiting now. */
function addWaiting(stage, minutes) {
  stage.count += 1;
  if (minutes > LONG_WAIT_MINUTES) stage.over180 += 1;
  stage.longest = Math.max(stage.longest ?? 0, minutes);
}

/** How long a visit has waited for the doctor (header "Origins"); age = minutes since registration. */
function doctorWaitMinutes(v, age, nowMs) {
  if (v.scrMs === null) return age;
  const since = Math.max(0, Math.round((nowMs - v.scrMs) / 60_000));
  return since > STALE_WAIT_MINUTES ? age : since;
}

/** Whole minutes from -> to, or null when negative or > SEGMENT_MAX_MINUTES. */
function segmentMinutes(fromMs, toMs) {
  const m = Math.round((toMs - fromMs) / 60_000);
  return m < 0 || m > SEGMENT_MAX_MINUTES ? null : m;
}

/**
 * Service-step sums: visits (n) and seconds per step; of those n visits,
 * the ones without a lab order (nolabN) and the sum of their totals in
 * seconds (nolabSec), header "Service steps".
 */
export function emptySteps() {
  return { n: 0, waitScreen: 0, screen: 0, waitDoctor: 0, doctor: 0, waitRx: 0, nolabN: 0, nolabSec: 0 };
}

/** Adds the step sums `b` to `a`. */
export function addSteps(a, b) {
  for (const k of Object.keys(a)) a[k] += b[k];
}

/** Step sums of one seen visit (n = 1), or null when it does not qualify (header "Service steps"). */
function serviceSteps(v) {
  const times = [v.regMs, v.scrMs, v.scrEndMs, v.docMs, v.docEndMs, v.rxMs];
  if (times.includes(null)) return null;
  const out = { n: 1 };
  for (const [i, key] of STEP_KEYS.entries()) {
    const ms = times[i + 1] - times[i];
    // an invalid time (NaN) does not qualify either
    if (!(ms >= 0 && ms <= SEGMENT_MAX_MINUTES * 60_000)) return null;
    out[key] = Math.round(ms / 1000);
  }
  // the same visit; its total is the sum of its steps, as for n
  out.nolabN = v.hasLab ? 0 : 1;
  out.nolabSec = v.hasLab ? 0 : STEP_KEYS.reduce((sum, k) => sum + out[k], 0);
  return out;
}

/**
 * { n, base, average minutes of each step and of the total, nolabN, nolabTotal (average total of
 * the visits without a lab order) } for reports (1 decimal; null without visits).
 */
export function stepStats(steps, base) {
  const avg = (seconds) => (steps.n ? round1(seconds / steps.n / 60) : null);
  const out = { n: steps.n, base };
  for (const k of STEP_KEYS) out[k] = avg(steps[k]);
  out.total = avg(STEP_KEYS.reduce((sum, k) => sum + steps[k], 0));
  out.nolabN = steps.nolabN;
  out.nolabTotal = steps.nolabN ? round1(steps.nolabSec / steps.nolabN / 60) : null;
  return out;
}

/** The provincial group of a counted visit with a registration time (header "Service steps"). */
export function groupOf(v) {
  return {
    period: bkkHour(v.regMs) < MORNING_END_HOUR ? "AM" : "PM",
    appt: v.appt === true,
    lab: v.hasLab === true,
    xray: v.hasXray === true,
    special: v.hasSpecial === true,
  };
}

const groupKey = (g) => [g.period, g.appt, g.lab, g.xray, g.special].map((x) => (x === true ? 1 : x === false ? 0 : x)).join("|");

/** Adds a seen visit to its group in `groups` (Map key -> group); steps = serviceSteps(v) or null. */
function addToGroups(groups, v, steps) {
  const g = groupOf(v);
  const key = groupKey(g);
  let e = groups.get(key);
  if (!e) {
    e = { ...g, seen: 0, steps: emptySteps() };
    groups.set(key, e);
  }
  e.seen += 1;
  if (steps) addSteps(e.steps, steps);
}

/** The groups of a Map (addToGroups) in a fixed order (period, then the flags). */
const sortedGroups = (groups) => [...groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, e]) => e);

/**
 * Provincial groups of one closed day (header "Service steps"): the visits
 * that aggregateDay counts as seen (same clinicSet), for the whole hospital.
 * -> [{ period: "AM" | "PM", appt, lab, xray, special, seen, steps (emptySteps shape) }],
 * only groups with seen > 0, in a fixed order (period, then the flags).
 */
export function aggregateGroups(visits, clinicSet) {
  const out = new Map();
  for (const v of visits) {
    if (!isCounted(v) || v.regMs === null || !isSeen(v, clinicSet)) continue;
    addToGroups(out, v, serviceSteps(v));
  }
  return sortedGroups(out);
}

/**
 * Per-clinic groups (db/021, header "Service steps") of one clinic aggregate
 * of aggregateDay: the shape and order of aggregateGroups, seen > 0 only.
 */
export function clinicGroupsOf(e) {
  return sortedGroups(e.groups);
}

/** Turnaround segments of aggregateLab in order (columns of db/020). */
export const LAB_SEGMENTS = ["collect", "process", "total"];

/** Empty turnaround segment: n measured, sec = their sum (whole seconds), over 60 / 120 min, dropped. */
export function emptyTat() {
  return { n: 0, sec: 0, over60: 0, over120: 0, dropped: 0 };
}

/** Adds the segment from -> to (ms) to t; a missing time changes nothing (header "Lab and X-ray turnaround"). */
function addTat(t, fromMs, toMs) {
  if (fromMs === null || toMs === null) return;
  const ms = toMs - fromMs;
  if (!(ms >= 0 && ms <= SEGMENT_MAX_MINUTES * 60_000)) {
    t.dropped += 1;
    return;
  }
  const sec = Math.round(ms / 1000);
  t.n += 1;
  t.sec += sec;
  if (sec > 3600) t.over60 += 1;
  if (sec > 7200) t.over120 += 1;
}

/**
 * Lab and X-ray turnaround of one closed day (header "Lab and X-ray
 * turnaround"): every counted visit with a registration time, seen or not,
 * for the whole hospital. -> [{ period, appt, labVisits, collect, process,
 * total, xrayVisits, xray }] (segments: emptyTat shape), only rows with
 * labVisits or xrayVisits > 0, in a fixed order (AM before PM, walk-in
 * before appointment).
 */
export function aggregateLab(visits) {
  const out = new Map();
  for (const v of visits) {
    if (!isCounted(v) || v.regMs === null) continue;
    const lab = v.labOrderMs !== null && v.labOrderMs !== undefined;
    const xray = v.hasXray === true && v.xrayRequestMs !== null && v.xrayRequestMs !== undefined;
    if (!lab && !xray) continue;
    const { period, appt } = groupOf(v);
    const key = `${period}|${appt ? 1 : 0}`;
    let e = out.get(key);
    if (!e) {
      e = { period, appt, labVisits: 0, collect: emptyTat(), process: emptyTat(), total: emptyTat(), xrayVisits: 0, xray: emptyTat() };
      out.set(key, e);
    }
    if (lab) {
      e.labVisits += 1;
      addTat(e.collect, v.labOrderMs, v.labReceiveMs ?? null);
      addTat(e.process, v.labReceiveMs ?? null, v.labReportMs ?? null);
      addTat(e.total, v.labOrderMs, v.labReportMs ?? null);
    }
    if (xray) {
      e.xrayVisits += 1;
      addTat(e.xray, v.xrayRequestMs, v.xrayAcceptMs ?? null);
    }
  }
  return [...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, e]) => e);
}

/** Seen by a doctor at a clinic (the board's definition). */
function isSeen(v, clinicSet) {
  return Boolean(v.docDep && v.docMs !== null && clinicSet.has(v.docDep));
}

/** Clinic lookups shared by aggregateDay and classifyFlow. */
function router(clinicSet, route) {
  const routeOf = (dep) => (dep && route.has(dep) && clinicSet.has(route.get(dep)) ? route.get(dep) : null);
  // Queue clinics = clinics some department is routed to. A clinic that is
  // no route target (e.g. eye 018: a few doctor exams, mostly not) never
  // collects not-yet-seen visits just because they sit in its department.
  const targets = new Set([...route.values()].filter((c) => clinicSet.has(c)));
  const asClinic = (dep) => (targets.has(dep) ? dep : null);
  /** Live clinic of a not-yet-seen visit: where the patient is now, or is headed. */
  const liveClinic = (v) => asClinic(v.curDep) ?? routeOf(v.curDep) ?? routeOf(v.mainDep);
  return { routeOf, liveClinic, targets };
}

/**
 * Live waiting state of a not-yet-seen visit headed to `clinic`: null (not
 * waiting: admitted, left the doctor queue, or stale) or { age, forDoctor }.
 */
function waitState(v, clinic, nowMs) {
  const age = Math.round((nowMs - v.regMs) / 60_000);
  if (v.admitted || DONE_DEPS.has(v.curDep) || age < 0 || age > STALE_WAIT_MINUTES) return null;
  return { age, forDoctor: v.screened || v.curDep === clinic };
}

/**
 * Where every visit of the day is now (header "Visit flow").
 *   visits: fetchVisits rows (all rows of the day); nowMs: HOSxP now
 * -> { total, counts: { [bucket]: n } }, sum(counts) === total === visits.length
 */
export function classifyFlow(visits, clinicSet, route, nowMs) {
  const bucketOf = flowClassifier(clinicSet, route, nowMs);
  const counts = Object.fromEntries(FLOW_BUCKETS.map((k) => [k, 0]));
  // bucket -> cur_dep -> n (department codes only; dry-run report)
  const byDep = Object.fromEntries(FLOW_BUCKETS.map((k) => [k, {}]));
  for (const v of visits) {
    const b = bucketOf(v);
    counts[b] += 1;
    const d = v.curDep || "-";
    byDep[b][d] = (byDep[b][d] ?? 0) + 1;
  }
  const total = visits.length;
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  if (sum !== total) throw new Error(`flow buckets sum ${sum} != total ${total}`);
  return { total, counts, byDep };
}

/**
 * The visit -> flow bucket rule of classifyFlow (header "Visit flow"), for
 * one visit at a time: classifyFlow and the bottleneck of today
 * (opd-bottleneck.mjs) use this same function, so a visit is in the same
 * bucket in both.
 */
export function flowClassifier(clinicSet, route, nowMs) {
  const r = router(clinicSet, route);
  const opdPoints = new Set([...r.targets, ...route.keys(), ...REGISTRATION_DEPS]);
  return (v) => {
    const outside = outsideOpd(v);
    if (outside) return outside;
    if (v.curDep === HOME_DEP) return "done";
    if (PHARMACY_DEPS.has(v.curDep)) return "pharmacy";
    const seen = isSeen(v, clinicSet);
    if (!seen && v.regMs !== null) {
      const clinic = r.liveClinic(v);
      const w = clinic ? waitState(v, clinic, nowMs) : null;
      if (w) return w.forDoctor ? "doctor" : "screening";
    }
    if (!v.curDep) return "other";
    if (LAB_DEPS.has(v.curDep)) return "lab";
    if (!opdPoints.has(v.curDep)) return "services";
    return seen ? "after_doctor" : "other";
  };
}

/**
 * Visits waiting now per clinic (header "Waiters"), live only. Non-stale
 * rows are exactly the board's waitingNow (stage 'doctor' = its
 * waitingForDoctor); stale rows are the same conditions past
 * STALE_WAIT_MINUTES. -> [{ vn, clinic, stage, stale, regMs, scrMs, curDep,
 * minutesSinceRegistration, minutesSinceScreening, labPending,
 * labPendingSinceMs, labReceivedMs }] (vn: join key only).
 */
export function listWaiters(visits, clinicSet, route, nowMs) {
  const r = router(clinicSet, route);
  const out = [];
  for (const v of visits) {
    if (!isCounted(v) || v.regMs === null || isSeen(v, clinicSet)) continue;
    const clinic = r.liveClinic(v);
    if (!clinic) continue;
    let w = waitState(v, clinic, nowMs);
    let stale = false;
    if (!w) {
      // stale: everything of waitState except the age limit
      const age = Math.round((nowMs - v.regMs) / 60_000);
      if (v.admitted || DONE_DEPS.has(v.curDep) || age <= STALE_WAIT_MINUTES) continue;
      w = { age, forDoctor: v.screened || v.curDep === clinic };
      stale = true;
    }
    out.push({
      vn: v.vn,
      clinic,
      stage: w.forDoctor ? "doctor" : "screening",
      stale,
      regMs: v.regMs,
      scrMs: v.scrMs,
      curDep: v.curDep || null,
      minutesSinceRegistration: w.age,
      minutesSinceScreening: v.scrMs === null ? null : Math.max(0, Math.round((nowMs - v.scrMs) / 60_000)),
      labPending: v.labPending === true,
      labPendingSinceMs: v.labPending === true ? (v.labPendingSinceMs ?? null) : null,
      labReceivedMs: v.labPending === true ? (v.labPendingReceivedMs ?? null) : null,
    });
  }
  return out;
}

/**
 * RESTRICTED: HN, queue number and X-ray state of the given visits
 * (header "Waiters"; lab pending comes with the visits). Only for
 * wait.opd_waiter; never log or print the result. -> Map vn -> { hn, oqueue, xrayOrdered }
 */
export async function fetchWaiterDetails(his, vns) {
  const out = new Map();
  for (let i = 0; i < vns.length; i += 500) {
    const chunk = vns.slice(i, i + 500);
    // execute() has no array expansion: one named placeholder per VN
    const params = Object.fromEntries(chunk.map((vn, j) => [`v${j}`, vn]));
    const rows = await his.query(
      `SELECT o.vn, o.hn, o.oqueue,
              EXISTS (SELECT 1 FROM xray_report x
                       WHERE x.vn = o.vn AND coalesce(x.xray_status_id, 0) <> 4) AS xray_ordered
         FROM ovst o
        WHERE o.vn IN (${chunk.map((_, j) => `:v${j}`).join(", ")})`,
      params,
    );
    for (const r of rows) {
      const hn = code(r.hn);
      if (!hn) continue;
      out.set(code(r.vn), {
        hn,
        oqueue: r.oqueue === null || r.oqueue === undefined ? null : num(r.oqueue),
        xrayOrdered: num(r.xray_ordered) === 1,
      });
    }
  }
  return out;
}

/** Rough wait for a patient arriving now (see header). */
export function estimateWait(waitingNow, seenLastHour) {
  if (seenLastHour <= 0) return null;
  return Math.min(STALE_WAIT_MINUTES, Math.ceil((waitingNow * 60) / seenLastHour));
}

// "Query มาตรฐาน" of the province (สสจ.) for OPD waiting times, used ONLY by
// scripts/sync-opd.mjs (finalized days) and scripts/backfill-opd.mjs
// (--province-std-only). Written to wait.opd_std_day / opd_std_group /
// opd_std_department (db/022) and shown by the แบบจังหวัด tab (/opd/province).
// Aggregates only: no HN is selected; one row per visit with coded fields
// and seconds, summed here per (period, department, appointment, lab/X-ray).
// The VN is selected ONLY as an in-memory join key (stdVisit().vn) for the
// bottleneck of today (scripts/lib/opd-bottleneck.mjs, db/024), as
// fetchVisits does for the waiters: never logged, printed or stored.
// Verified with db-cli against the province's query on HOSxP (2026-12-08
// .. 2026-12-11, docs/opd-history.md "แท็บแบบจังหวัด"): the same visits,
// counts and averages. Selecting o.vn did not change the EXPLAIN (STD_PLAN,
// checked 2026-12-17).
//
// The province's query (kept verbatim in docs/opd-history.md) per visit
// (GROUP BY v.vn of ovst LEFT JOIN ovst_service_time, rx_dispenser_detail,
// lab_head, xray_head, prscrpt_delivery, opitemrece, kskdepartment):
//   visits        every ovst row of the days whose main_dep is a
//                 kskdepartment code (k.depcode <> ''): ER, lab-only,
//                 off-site and admitted visits included, no merge rules
//   opd_name      kskdepartment.department of main_dep (no two departments
//                 share a name, checked 2026-12-14, so we group by code)
//   new_visit     MIN(service_end of OPD-NEW-VISIT%), else vstdate + vsttime
//   begin_screen  MIN(service_begin of OPD-SCREEN%)
//   end_screen    MIN(service_end of OPD-SCREEN%) (not of the same row)
//   begin_doctor  MIN(service_begin of OPD-DOCTOR%) at ANY department
//   end_doctor    MIN(service_end of OPD-DOCTOR%)
//   rx_finish     MAX(rx_dispenser_datetime) of ANY dispenser type when the
//                 visit has a drug (ovstost = '99' and an opitemrece row with
//                 icode LIKE '1%'), else end_doctor (so waitfordrug = 0)
//   visit_oapp    ovstist = '02' (NULL / other = N)
//   have_lab_xray any lab_head or xray_head row of the visit (lh.vn > 0 /
//                 xh.vn > 0: the vn compared as a number, true for every vn)
//   waitforscreen = begin_screen - new_visit, waitfordoctor = begin_doctor -
//   end_screen, waitfordrug = rx_finish - end_doctor, total_alltime =
//   rx_finish - new_visit, each (TIME_TO_SEC(a) - TIME_TO_SEC(b)) / 60:
//   the TIME of day only, so a step across midnight is negative; NULL when
//   a time is missing. The province's AVG skips NULL and keeps negative
//   values, and so do we (no limits, no ordering rule).
//   AM = vsttime < '12:00:00', PM = the rest (vsttime is never NULL here).
//
// Today (db/023, "ค่าเฉลี่ยวันนี้" of /opd): the same query and formulas on
// the day so far, with ONE difference (stdVisitToday): drug and total count
// only visits already closed (ovstost = '99', column "closed"). An open
// visit has no drug in the province's formula (its CASE needs '99'), so its
// rx_finish would be end_doctor and waitfordrug 0: counting it would pull
// the average down until the visit is closed. Screen and doctor count as
// soon as their times exist. After the day is closed, the finalized figures
// (opd_std_day) are the province's numbers; today's are provisional.
//
// Manual (db/025, the แบบจังหวัด tab "แบ่งตาม สาขา"): the province's manual of
// datacenter.plkhealth.go.th/opd-wait sends one row per hospital, record
// date, opd_code (2-digit ovst.spclty) and patient_group A1-A4 / W1-W4
// (A = appointment, W = walk-in; 1 = before 12:00 without an extra test,
// 2 = after 12:00 without, 3 = before 12:00 with LAB / X-RAY / special
// investigation, 4 = after 12:00 with). The same per-visit query also gives
//   spclty    ovst.spclty (counted when it is a code of the spclty table,
//             as the province's query joins spclty; ~3 visits a fortnight
//             have none)
//   admitted  ovst.an <> '' (admitted from this visit: the manual leaves
//             same-day admissions out; the province's txt query does not)
//   delivery  a prscrpt_delivery row of the vn (drug sent by post / health
//             rider; any status): the manual counts its drug wait as 0, so
//             drugM / totalM use rx = end_doctor for those visits
//   special   ASSUMPTION: an opitemrece row of the vn with income '09'
//             (SPECIAL_INCOME, "ค่าตรวจวินิจฉัยโดยวิธีพิเศษอื่นๆ", e.g. EKG,
//             ultrasound), the rule of db/019; the manual's "extra test"
//             = lab_xray OR special
// All four are stored as dimensions (aggregateStdSpclty), so the reader
// computes both definitions from the same rows: "ตามคู่มือ" (admitted out,
// drugM / totalM, extra = lab_xray OR special) and "ตาม query" (every
// visit, drug / total, extra = lab_xray). The opitemrece lookup now returns
// drug item and special together (one lookup, as before); prscrpt_delivery
// is one more lookup by its unique vn (eq_ref, STD_PLAN "pd", EXPLAIN
// checked 2026-12-21). The spclty names come with the kskdepartment names
// in one small read (fetchStdLookups).
//
// Query shape (header "Query shape" of hosxp-opd.mjs, plan check STD_PLAN in
// plan-check.mjs): no derived table and no GROUP BY over joins; every visit
// of ONE day looks up its own rows by vn in correlated subqueries (one per
// table), the conditions sit inside CASE / aggregates. TIME_TO_SEC and the
// comparisons run in MariaDB itself, so collations and the time-of-day rule
// are exactly the province's. Departments come from one small read of
// kskdepartment (fetchStdDepartments).

import { SyncError } from "./hosxp.mjs";
import { SPECIAL_INCOME } from "./hosxp-opd.mjs";
import { planProblem, STD_PLAN } from "./plan-check.mjs";

/**
 * Measures of the province's query, in column order of db/022: its four
 * output columns (screen = waitforscreen, doctor = waitfordoctor, drug =
 * waitfordrug, total = total_alltime) and its two service times that the
 * query computes but does not output (screenTime = timetoscreen, doctorTime =
 * timetodcotor), kept for later pages.
 */
export const STD_MEASURES = ["screen", "doctor", "drug", "total", "screenTime", "doctorTime"];

const STD_SQL = `SELECT o.vn, o.main_dep, o.spclty,
            o.vsttime < '12:00:00' AS am,
            o.ovstist = '02' AS appt,
            o.ovstost = '99' AS closed,
            COALESCE(o.at_hospital, '') = BINARY 'N' AS offsite,
            COALESCE(o.an, '') <> '' AS admitted,
            EXISTS (SELECT 1 FROM prscrpt_delivery pd WHERE pd.vn = o.vn) AS delivery,
            (o.vn > 0 AND (EXISTS (SELECT 1 FROM lab_head lh WHERE lh.vn = o.vn)
                           OR EXISTS (SELECT 1 FROM xray_head xh WHERE xh.vn = o.vn))) AS lab_xray,
            (SELECT CONCAT(COALESCE(MAX(r.icode LIKE '1%'), ''), '|', COALESCE(MAX(r.income = :specialIncome), 0))
               FROM opitemrece r WHERE r.vn = o.vn) AS items,
            (SELECT CONCAT(
                      COALESCE(TIME_TO_SEC(COALESCE(MIN(CASE WHEN t.ovst_service_time_type_code LIKE 'OPD-NEW-VISIT%'
                                                             THEN t.service_end_datetime END),
                                                    CONCAT(o.vstdate, ' ', o.vsttime))), ''), '|',
                      COALESCE(TIME_TO_SEC(MIN(CASE WHEN t.ovst_service_time_type_code LIKE 'OPD-SCREEN%'
                                                    THEN t.service_begin_datetime END)), ''), '|',
                      COALESCE(TIME_TO_SEC(MIN(CASE WHEN t.ovst_service_time_type_code LIKE 'OPD-SCREEN%'
                                                    THEN t.service_end_datetime END)), ''), '|',
                      COALESCE(TIME_TO_SEC(MIN(CASE WHEN t.ovst_service_time_type_code LIKE 'OPD-DOCTOR%'
                                                    THEN t.service_begin_datetime END)), ''), '|',
                      COALESCE(TIME_TO_SEC(MIN(CASE WHEN t.ovst_service_time_type_code LIKE 'OPD-DOCTOR%'
                                                    THEN t.service_end_datetime END)), ''))
               FROM ovst_service_time t
              WHERE t.vn = o.vn) AS st,
            (SELECT TIME_TO_SEC(MAX(x.rx_dispenser_datetime)) FROM rx_dispenser_detail x
              WHERE x.vn = o.vn) AS rx_sec
       FROM ovst o
      WHERE o.vstdate = :d`;

const stdParams = (date) => ({ d: date, specialIncome: SPECIAL_INCOME });

const num = (v) => Number(v ?? 0);
const code = (v) => (v === null || v === undefined ? "" : String(v).trim());
/** "" / NULL -> null, else a number of seconds. */
const sec = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/** a - b, NULL when either is NULL (as MariaDB). */
const diff = (a, b) => (a === null || b === null ? null : a - b);

/** EXPLAIN only (nothing is read): throws SyncError HIS_PLAN_* unless the plan is the expected one. */
export async function checkStdPlan(his, date) {
  const problem = planProblem(await his.query(`EXPLAIN ${STD_SQL}`, stdParams(date)), STD_PLAN);
  if (problem) throw new SyncError(`HIS_PLAN_${problem}`, "query plan refused");
}

/**
 * kskdepartment: depcode -> department exactly as HOSxP holds it (the
 * province's opd_name, e.g. "061-จุดซักประวัติ..."); empty codes left out
 * (k.depcode <> '').
 */
export async function fetchStdDepartments(his) {
  return (await fetchStdLookups(his)).departments;
}

/**
 * Both name lists of the standard query in ONE small read (db/025: the
 * same number of HOSxP queries per run as before):
 *   departments  kskdepartment depcode -> department (as fetchStdDepartments)
 *   spclties     spclty spclty -> name (the province's opd_name of the
 *                แบบจังหวัด manual, opd_code = the 2-digit spclty)
 * Empty codes left out (the province's spclty <> '').
 */
export async function fetchStdLookups(his) {
  const rows = await his.query(
    `SELECT 'd' AS k, depcode AS c, department AS label FROM kskdepartment
     UNION ALL
     SELECT 's', spclty, name FROM spclty`,
  );
  const departments = new Map();
  const spclties = new Map();
  for (const r of rows) {
    const c = code(r.c);
    if (!c) continue;
    (r.k === "s" ? spclties : departments).set(c, String(r.label ?? "").trim() || c);
  }
  return { departments, spclties };
}

/**
 * One row per ovst row of `date` (ALL of them; aggregateStd leaves out those
 * without a department), coded fields and seconds of the day only:
 * { mainDep, am, appt, labXray, offsite, closed, screen, doctor, drug, total, screenTime, doctorTime }
 * (seconds or null). offsite = ovst.at_hospital 'N' (as hosxp-opd.mjs "Off-site"):
 * NOT a filter of the province, stored apart only so later pages can leave them out.
 */
export async function fetchStdVisits(his, date) {
  const rows = await his.query(STD_SQL, stdParams(date));
  return rows.map(stdVisit);
}

/**
 * The province's per-visit formulas (pure; shared with later pages): times
 * are TIME_TO_SEC values (seconds of the time of day) or null. NULL in ->
 * NULL out, negative results kept, exactly as (TIME_TO_SEC(a) -
 * TIME_TO_SEC(b)) in MariaDB (before its / 60).
 * { nv new_visit, bs/es begin/end_screen, bd/ed begin/end_doctor, rx rx_finish }
 */
export function stdMetrics({ nv = null, bs = null, es = null, bd = null, ed = null, rx = null }) {
  return {
    screen: diff(bs, nv),
    doctor: diff(bd, es),
    drug: diff(rx, ed),
    total: diff(rx, nv),
    screenTime: diff(es, bs),
    doctorTime: diff(ed, bd),
  };
}

/**
 * A row of STD_SQL -> the visit's measures (exported for tests and checks).
 * Also, for the bottleneck of today only (opd-bottleneck.mjs): vn (in-memory
 * join key, never output), hasDrug (closed with a drug item: the province's
 * CASE) and times { nv, bs, es, bd, ed, rx } (seconds of the day, the inputs
 * of stdMetrics). aggregateStd ignores them.
 */
export function stdVisit(r) {
  const [nv, bs, es, bd, ed] = String(r.st ?? "").split("|").map(sec);
  const [drugItem, specialItem] = String(r.items ?? "").split("|");
  const closed = num(r.closed) === 1;
  // the province's CASE: a drug only of a closed visit (ovstost '99')
  const hasDrug = closed && drugItem === "1";
  const rx = hasDrug ? sec(r.rx_sec) : (ed ?? null);
  const delivery = num(r.delivery) === 1;
  const m = stdMetrics({ nv, bs, es, bd, ed, rx });
  // the manual (header "Manual"): drug sent by post / rider = no wait for the drug
  const manual = delivery ? stdMetrics({ nv, bs, es, bd, ed, rx: ed ?? null }) : m;
  return {
    vn: code(r.vn),
    hasDrug,
    times: { nv: nv ?? null, bs: bs ?? null, es: es ?? null, bd: bd ?? null, ed: ed ?? null, rx },
    mainDep: code(r.main_dep),
    spclty: code(r.spclty),
    am: num(r.am) === 1,
    appt: num(r.appt) === 1,
    labXray: num(r.lab_xray) === 1,
    special: specialItem === "1",
    admitted: num(r.admitted) === 1,
    delivery,
    offsite: num(r.offsite) === 1,
    closed,
    ...m,
    drugM: manual.drug,
    totalM: manual.total,
  };
}

/**
 * Today (db/023, db/025): a visit of stdVisit() with drug and total (both
 * variants) left out (null) while the visit is not closed yet (header
 * "Today"); else unchanged.
 */
export function stdVisitToday(v) {
  return v.closed ? v : { ...v, drug: null, total: null, drugM: null, totalM: null };
}

const emptyMeasure = () => ({ n: 0, sec: 0, neg: 0 });

/**
 * visits: fetchStdVisits(); departments: fetchStdDepartments().
 * -> { read, included, groups: [{ period 'AM'|'PM', dep, appt, labXray, visits,
 *      offsite, <STD_MEASURES>: { n (non-NULL values), sec (their sum, may be negative), neg (values < 0) } }] }
 * Only groups with visits > 0; at most 2 x 2 x 2 x 2 per department.
 */
export function aggregateStd(visits, departments) {
  const map = new Map();
  let included = 0;
  for (const v of visits) {
    if (!v.mainDep || !departments.has(v.mainDep)) continue;
    included += 1;
    const period = v.am ? "AM" : "PM";
    const key = `${period}|${v.mainDep}|${v.appt}|${v.labXray}|${v.offsite}`;
    let g = map.get(key);
    if (!g) {
      g = { period, dep: v.mainDep, appt: v.appt, labXray: v.labXray, offsite: v.offsite, visits: 0 };
      for (const m of STD_MEASURES) g[m] = emptyMeasure();
      map.set(key, g);
    }
    g.visits += 1;
    for (const m of STD_MEASURES) {
      if (v[m] === null) continue;
      g[m].n += 1;
      g[m].sec += v[m];
      if (v[m] < 0) g[m].neg += 1;
    }
  }
  const groups = [...map.values()].sort(
    (a, b) =>
      a.dep.localeCompare(b.dep) || a.period.localeCompare(b.period) || Number(a.appt) - Number(b.appt) ||
      Number(a.labXray) - Number(b.labXray) || Number(a.offsite) - Number(b.offsite),
  );
  return { read: visits.length, included, groups };
}

/**
 * Today (db/023): aggregateStd of the day so far with stdVisitToday (drug and
 * total only of closed visits), plus closed = included visits with ovstost '99'.
 */
export function aggregateStdToday(visits, departments) {
  const agg = aggregateStd(visits.map(stdVisitToday), departments);
  const closed = visits.filter((v) => v.closed && v.mainDep && departments.has(v.mainDep)).length;
  return { ...agg, closed };
}

/**
 * Measures of db/025 (opd_std_spclty_group), in column order: STD_MEASURES,
 * then the manual's drug and total (drugM / totalM = drug_m / total_m: the
 * drug sent by post or health rider counts 0 min, header "Manual").
 */
export const SPCLTY_MEASURES = [...STD_MEASURES, "drugM", "totalM"];

/** The dimensions of a group of db/025, in key and sort order. */
const SPCLTY_FLAGS = ["appt", "labXray", "special", "admitted", "delivery"];

/**
 * db/025 (header "Manual"): the same visits grouped by spclty instead of
 * main_dep. visits: fetchStdVisits() (stdVisitToday for today); spclties:
 * fetchStdLookups().spclties. A visit counts when its ovst.spclty is a code
 * of the spclty table (the province's join and spclty <> ''); admitted
 * visits, the special investigation and the delivery are dimensions (the
 * reader chooses the definition).
 * -> { read, included, closed, groups: [{ period, spclty, appt, labXray, special,
 *      admitted, delivery, visits, <SPCLTY_MEASURES>: { n, sec, neg } }] }
 */
export function aggregateStdSpclty(visits, spclties) {
  const map = new Map();
  let included = 0;
  let closed = 0;
  for (const v of visits) {
    if (!v.spclty || !spclties.has(v.spclty)) continue;
    included += 1;
    if (v.closed) closed += 1;
    const period = v.am ? "AM" : "PM";
    const key = [period, v.spclty, ...SPCLTY_FLAGS.map((f) => (v[f] ? 1 : 0))].join("|");
    let g = map.get(key);
    if (!g) {
      g = { period, spclty: v.spclty, visits: 0 };
      for (const f of SPCLTY_FLAGS) g[f] = v[f] === true;
      for (const m of SPCLTY_MEASURES) g[m] = emptyMeasure();
      map.set(key, g);
    }
    g.visits += 1;
    for (const m of SPCLTY_MEASURES) {
      if (v[m] === null || v[m] === undefined) continue;
      g[m].n += 1;
      g[m].sec += v[m];
      if (v[m] < 0) g[m].neg += 1;
    }
  }
  const groups = [...map.values()].sort(
    (a, b) =>
      a.spclty.localeCompare(b.spclty) || a.period.localeCompare(b.period) ||
      SPCLTY_FLAGS.reduce((d, f) => d || Number(a[f]) - Number(b[f]), 0),
  );
  return { read: visits.length, included, closed, groups };
}

/** Hospital totals of aggregateStd (logs and dry runs: no department figures). */
export function stdTotals(agg) {
  const t = { visits: 0 };
  for (const m of STD_MEASURES) t[m] = emptyMeasure();
  for (const g of agg.groups) {
    t.visits += g.visits;
    for (const m of STD_MEASURES) {
      t[m].n += g[m].n;
      t[m].sec += g[m].sec;
      t[m].neg += g[m].neg;
    }
  }
  const avg = (x) => (x.n ? Math.round((x.sec / x.n / 60) * 100) / 100 : null);
  return {
    read: agg.read,
    included: agg.included,
    groups: agg.groups.length,
    ...Object.fromEntries(STD_MEASURES.map((m) => [m, { n: t[m].n, avg: avg(t[m]), negative: t[m].neg }])),
  };
}

/** "std read=… included=… groups=… screen n=… avg=… ..." for log lines (hospital totals only). */
export function stdText(agg) {
  const t = stdTotals(agg);
  return (
    `std read=${t.read} included=${t.included} groups=${t.groups} ` +
    STD_MEASURES.slice(0, 4).map((m) => `${m} n=${t[m].n} avg=${t[m].avg?.toFixed(2) ?? "-"} neg=${t[m].negative}`).join(" ")
  );
}

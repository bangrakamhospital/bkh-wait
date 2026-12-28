// Lab dashboard (/lab, db/026): daily aggregates of the hospital laboratory
// read from HOSxP, used ONLY by scripts/sync-lab.mjs (days before today) and
// scripts/backfill-lab.mjs (history). Written to wait.lab_day* (db/026) by
// scripts/lib/lab-write.mjs. Aggregates only: no HN, VN, AN, order number or
// person name is selected; per order only coded fields and minutes, added up
// here (aggregateLabDay) and never stored or logged one by one.
//
// Definitions (checked with db-cli on HOSxP, 2026-12-28, Oct-Dec 2026):
//
// Day        a calendar day (Asia/Bangkok). Orders and items belong to
//            lab_head.order_date (indexed: ix_order_date); cancelled orders to
//            DATE(lab_head_abort.abort_datetime); income to opitemrece.rxdate.
// Order      ("ใบสั่ง") a lab_head row of the day with at least one lab_order
//            row. The empty "master" orders (form "00 - LAB ...", item_count 0,
//            no lab_order rows; their split orders link to them) are left out
//            (counted only in heads_read).
// Item       ("รายการตรวจ") a lab_order row of such an order. A profile counts
//            each of its rows (a CBC is ~35 rows), as HOSxP's item_count does.
// Department of an order (DEPTS):
//   ER       lab_head.order_department = ER_DEP ('011', the ER room of
//            kskdepartment, as ER_DEP of hosxp-opd.mjs), OPD or IPD alike: the
//            point that ordered it. lab_priority_id is mostly NULL and not
//            used. (Visits with an er_regist row that were ordered from an OPD
//            room count as OPD: the order came from that room.)
//   IPD      lab_head.department = 'IPD' (not ER)
//   OPD      every other order
// Turnaround (TAT, "receive -> report"), per order:
//   start    TIMESTAMP(receive_date, receive_time)
//   end      TIMESTAMP(report_date, report_time) of an order with
//            confirm_report = 'Y' (report_date is then always set)
//   minutes  TIMESTAMPDIFF(MINUTE, start, end) (whole minutes, truncated)
//   Only orders of TAT_FORM_IDS (the routine in-house forms): left out are
//   "08 - EXTERNAL LAB" (sent out, days), "LAB รายงานผลเอง" (results keyed
//   by the ordering room), pathology, special tests and microbiology
//   (cultures take days), the master form and orders without a form.
//   Not measured: no receive time, or the report is not confirmed (pending).
//   Clock skew: the receive time is stamped by the lab's PCs and is often a
//   few minutes after the report time (a report "before" the receive: ~3-16 %
//   of the orders, almost all within 60 min, mostly fast tests). Values from
//   -NEG_TOLERANCE_MIN to -1 count as 0 minutes ("clamped"); lower values and
//   values above MAX_TAT_MIN (24 h) are dropped (not in n, counted apart).
//   The appointment flag (lab_head.appointment) is never set in HOSxP here;
//   orders made ahead by the appointment system (lab_request_type_id 3) do
//   not distort this TAT because it starts at the receipt of the specimen.
//   Kept as a histogram of whole minutes per (day, department, test group),
//   so medians, percentiles and "% within target" are exact for any range.
// Test groups (TEST_GROUPS): an order is in a group when one of its items has
//   one of the group's lab_items_code (the order's TAT then counts in every
//   group it has); ALL = every TAT order.
// Receive hour: HOUR(receive_time) of the orders received on their order day
//   (receipts on a later day, ~0.2 %, are left out of the heatmap).
// Results per item (lab_order): resulted = lab_order_result not empty,
//   abnormal_result = 'Y', critical_result = 'Y' (flags set by HOSxP / LIS).
// Cancelled orders (lab_head_abort): the row of a cancelled order is moved
//   there (it is no longer in lab_head); by lab_abort_type_id (NULL -> 0).
//   department / order_date are mostly NULL there, so cancellations are not
//   split by department.
// Duplicate-order reasons (lab_head_reason): reason rows of the day's orders,
//   by lab_head_reason_type_id (orders = distinct orders, items = rows).
// Income: opitemrece rows with income = LAB_INCOME ('07' "ค่าตรวจวินิจฉัยทาง
//   เทคนิคการแพทย์และพยาธิวิทยา") of rxdate = day, sum_price summed per
//   inpatient (an <> '') and pttype.hipdata_code of the row's pttype.
//
// Query safety (README "HOSxP query safety"): every statement covers ONE day,
// every plan is checked against an allow-list before it runs
// (plan-check.mjs LAB_*_PLAN; EXPLAIN checked 2026-12-28): lab_head by
// ix_order_date (ref, ~1,000-1,300 orders a day) with lab_order /
// lab_head_reason looked up by the order number, opitemrece by ix_rxdate,
// pttype by its primary key; lab_head_abort (small, ~8,000 rows, no date
// index) is the only full scan, allowed up to LAB_ABORT_MAX_ROWS.

import { SyncError } from "./hosxp.mjs";
import { ER_DEP } from "./hosxp-opd.mjs";
import {
  LAB_ABORT_PLAN,
  LAB_HEADS_PLAN,
  LAB_INCOME_PLAN,
  LAB_ITEMS_PLAN,
  LAB_REASON_PLAN,
  labPlanProblem,
} from "./plan-check.mjs";

/** Departments of an order, in display order. */
export const DEPTS = ["OPD", "IPD", "ER"];

/**
 * lab_head.form_id of the routine in-house forms whose orders are measured:
 * 12 "01 - HEMOTOLOGY", 15 "02 - MICROSCOPY", 16 "03 - CHEMISTRY",
 * 1 "04 - BLOOD BANK", 5 "05 - IMMUNOLOGY", 23 "LAB ANC".
 */
export const TAT_FORM_IDS = [12, 15, 16, 1, 5, 23];

/** Report earlier than the receive by at most this many minutes: counted as 0 (clock skew). */
export const NEG_TOLERANCE_MIN = 60;
/** Longest TAT kept (24 h); longer ones are dropped. */
export const MAX_TAT_MIN = 1440;

/** opitemrece.income of the lab ("07 ค่าตรวจวินิจฉัยทางเทคนิคการแพทย์และพยาธิวิทยา"). */
export const LAB_INCOME = "07";

/**
 * Key test groups of the TAT table: code (stored), and the lab_items_code
 * of HOSxP that put an order in the group (names as lab_items holds them).
 * Changing a list changes only days computed afterwards (backfill --redo).
 */
export const TEST_GROUPS = [
  { code: "CBC", items: [5] }, // WBC count (every CBC has it)
  { code: "DM_LIPID", items: [76, 334, 102, 103, 91, 876] }, // FBS, HbA1c, Cholesterol, TG, HDL-C, LDL-C
  { code: "RENAL", items: [77, 78, 921] }, // BUN, Creatinine, eGFR
  { code: "ELYTE", items: [240, 241, 249, 515] }, // Na, K, Cl, Bicarbonate
  { code: "LFT", items: [94, 95, 97, 98, 99, 100, 101] }, // TP, Albumin, TB, DB, AST, ALT, ALP
  { code: "UA", items: [44, 284, 285, 501] }, // pH, Protein(U), Sugar(U), Color
  { code: "COAG", items: [200, 201, 202] }, // PT, INR, PTT
  { code: "TROP", items: [331, 332] }, // Troponin I (hs), Troponin T
  { code: "THYROID", items: [339, 340, 341] }, // TSH, FT4, FT3
];

/** The group of every TAT order. */
export const ALL_GROUP = "ALL";

const KEY_ITEMS = [...new Set(TEST_GROUPS.flatMap((g) => g.items))].sort((a, b) => a - b);
const GROUP_OF_ITEM = new Map(TEST_GROUPS.flatMap((g) => g.items.map((i) => [i, g.code])));

const DEPT_SQL = `CASE WHEN h.order_department = :erDep THEN 'ER' WHEN h.department = 'IPD' THEN 'IPD' ELSE 'OPD' END`;

/**
 * One row per lab_head row of the day (also the masters): coded fields only.
 * items = "<lab_order rows>|<key item codes of the order, comma separated>"
 * from ONE lookup by the order number.
 */
const HEADS_SQL = `SELECT ${DEPT_SQL} AS dept,
            COALESCE(h.form_id, 0) AS form_id,
            h.confirm_report = 'Y' AS confirmed,
            (h.receive_date IS NOT NULL AND h.receive_time IS NOT NULL) AS received,
            h.receive_date = h.order_date AS recv_same_day,
            HOUR(h.receive_time) AS recv_hour,
            CASE WHEN h.confirm_report = 'Y'
                 THEN TIMESTAMPDIFF(MINUTE, TIMESTAMP(h.receive_date, h.receive_time),
                                    TIMESTAMP(h.report_date, h.report_time)) END AS tat_min,
            (SELECT CAST(CONCAT(COUNT(*), '|',
                                COALESCE(GROUP_CONCAT(DISTINCT CASE WHEN FIND_IN_SET(lo.lab_items_code, :keyItems)
                                                                    THEN lo.lab_items_code END), '')) AS CHAR)
               FROM lab_order lo
              WHERE lo.lab_order_number = h.lab_order_number) AS items
       FROM lab_head h
      WHERE h.order_date = :d`;

/** Items of the day's orders per department and lab_items_code (masters have none). */
const ITEMS_SQL = `SELECT ${DEPT_SQL} AS dept, lo.lab_items_code AS item,
            COUNT(*) AS items,
            SUM(COALESCE(lo.lab_order_result, '') <> '') AS resulted,
            SUM(COALESCE(lo.abnormal_result, '') = 'Y') AS abnormal,
            SUM(COALESCE(lo.critical_result, '') = 'Y') AS critical
       FROM lab_head h
       JOIN lab_order lo ON lo.lab_order_number = h.lab_order_number
      WHERE h.order_date = :d
      GROUP BY 1, 2`;

const ABORT_SQL = `SELECT COALESCE(a.lab_abort_type_id, 0) AS abort_type, COUNT(*) AS orders
       FROM lab_head_abort a
      WHERE a.abort_datetime >= :d AND a.abort_datetime < :d + INTERVAL 1 DAY
      GROUP BY 1`;

const REASON_SQL = `SELECT r.lab_head_reason_type_id AS reason_type,
            COUNT(DISTINCT r.lab_order_number) AS orders, COUNT(*) AS items
       FROM lab_head h
       JOIN lab_head_reason r ON r.lab_order_number = h.lab_order_number
      WHERE h.order_date = :d
      GROUP BY 1`;

const INCOME_SQL = `SELECT COALESCE(r.an, '') <> '' AS ipd, COALESCE(pt.hipdata_code, '') AS hipdata,
            COUNT(*) AS items, COALESCE(SUM(r.sum_price), 0) AS amount
       FROM opitemrece r
       LEFT JOIN pttype pt ON pt.pttype = r.pttype
      WHERE r.rxdate = :d AND r.income = :income
      GROUP BY 1, 2`;

/**
 * Names of the codes the dashboard shows (small tables, read once per run).
 * Two lab_form_head rows may share a form_id (12: "01 - HEMOTOLOGY" and a
 * program form): MIN(form_name) picks one deterministically (the coded name).
 */
const LABELS_SQL = `SELECT 'item' AS kind, lab_items_code AS code, lab_items_name AS label FROM lab_items
     UNION ALL SELECT 'form', form_id, MIN(form_name) FROM lab_form_head WHERE form_id IS NOT NULL GROUP BY form_id
     UNION ALL SELECT 'abort', lab_abort_type_id, lab_abort_type_name FROM lab_abort_type
     UNION ALL SELECT 'reason', lab_head_reason_type_id, lab_head_reason_type_name FROM lab_head_reason_type`;

/** The statements of one day with their parameters and plans (exported for checks and tests). */
export const LAB_QUERIES = {
  heads: { sql: HEADS_SQL, plan: LAB_HEADS_PLAN, params: (d) => ({ d, erDep: ER_DEP, keyItems: KEY_ITEMS.join(",") }) },
  items: { sql: ITEMS_SQL, plan: LAB_ITEMS_PLAN, params: (d) => ({ d, erDep: ER_DEP }) },
  abort: { sql: ABORT_SQL, plan: LAB_ABORT_PLAN, params: (d) => ({ d }) },
  reason: { sql: REASON_SQL, plan: LAB_REASON_PLAN, params: (d) => ({ d }) },
  income: { sql: INCOME_SQL, plan: LAB_INCOME_PLAN, params: (d) => ({ d, income: LAB_INCOME }) },
};

const num = (v) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const flag = (v) => num(v) === 1;
const intOrNull = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
};

/** EXPLAIN only (nothing is read) of every statement of `day`: throws SyncError HIS_PLAN_<q>_<reason>. */
export async function checkLabPlans(his, day) {
  for (const [name, q] of Object.entries(LAB_QUERIES)) {
    const problem = labPlanProblem(await his.query(`EXPLAIN ${q.sql}`, q.params(day)), q.plan);
    if (problem) throw new SyncError(`HIS_PLAN_${name.toUpperCase()}_${problem}`, "query plan refused");
  }
}

/** Names of items, forms, abort types and reason types: Map kind -> Map code -> name. */
export async function fetchLabLabels(his) {
  const rows = await his.query(LABELS_SQL);
  const out = new Map([["item", new Map()], ["form", new Map()], ["abort", new Map()], ["reason", new Map()]]);
  for (const r of rows) {
    const code = intOrNull(r.code);
    const label = String(r.label ?? "").trim();
    if (code === null || !out.has(r.kind) || !label) continue;
    out.get(r.kind).set(code, label.slice(0, 200));
  }
  return out;
}

/** Every statement of one day (the plans must have been checked). -> raw rows per statement. */
export async function fetchLabDay(his, day) {
  const out = {};
  for (const [name, q] of Object.entries(LAB_QUERIES)) out[name] = await his.query(q.sql, q.params(day));
  return out;
}

/** "n|5,76" -> { count: n, codes: [5, 76] } (pure). */
export function parseItems(v) {
  const text = Buffer.isBuffer(v) ? v.toString("utf8") : String(v ?? "");
  const [count, codes = ""] = text.split("|");
  return {
    count: num(count),
    codes: codes
      .split(",")
      .map((c) => intOrNull(c.trim()))
      .filter((c) => c !== null),
  };
}

/** Test groups of an order from its key item codes, ALL first (pure). */
export function groupsOf(codes) {
  const set = new Set();
  for (const c of codes) {
    const g = GROUP_OF_ITEM.get(c);
    if (g) set.add(g);
  }
  return [ALL_GROUP, ...TEST_GROUPS.map((g) => g.code).filter((g) => set.has(g))];
}

/**
 * Minutes of one TAT value -> { kind: "kept", minutes, clamped } | { kind: "dropped" } (pure,
 * header "Turnaround"). null (not measurable) -> null.
 */
export function tatValue(minutes) {
  if (minutes === null || minutes === undefined) return null;
  if (minutes < -NEG_TOLERANCE_MIN || minutes > MAX_TAT_MIN) return { kind: "dropped" };
  return { kind: "kept", minutes: Math.max(0, minutes), clamped: minutes < 0 };
}

const deptOf = (v) => (DEPTS.includes(v) ? v : "OPD");

/**
 * Raw rows of one day (fetchLabDay) -> the day's aggregates (pure):
 * { headsRead, recvHours[24], volume: [{ dept, formId, orders, items, received, confirmed }],
 *   tat: [{ dept, group, eligible, n, clamped, dropped, hist: [[minute, count], ...] }],
 *   items: [{ dept, item, items, resulted, abnormal, critical }],
 *   aborts: [{ type, orders }], reasons: [{ type, orders, items }],
 *   income: [{ ipd, hipdata, items, amount }] }
 * Sorted, so two reads of the same data give the same rows.
 */
export function aggregateLabDay(raw) {
  const recvHours = Array(24).fill(0);
  const volume = new Map();
  const tat = new Map();
  const tatForms = new Set(TAT_FORM_IDS);
  for (const r of raw.heads ?? []) {
    const { count, codes } = parseItems(r.items);
    if (count === 0) continue; // master / empty order
    const dept = deptOf(r.dept);
    const formId = num(r.form_id);
    const received = flag(r.received);
    const confirmed = flag(r.confirmed);
    const vk = `${dept}|${formId}`;
    let v = volume.get(vk);
    if (!v) volume.set(vk, (v = { dept, formId, orders: 0, items: 0, received: 0, confirmed: 0 }));
    v.orders += 1;
    v.items += count;
    if (received) v.received += 1;
    if (confirmed) v.confirmed += 1;
    const hour = intOrNull(r.recv_hour);
    if (received && flag(r.recv_same_day) && hour !== null && hour >= 0 && hour < 24) recvHours[hour] += 1;
    if (!tatForms.has(formId)) continue;
    const value = received && confirmed ? tatValue(intOrNull(r.tat_min)) : null;
    for (const group of groupsOf(codes)) {
      const tk = `${dept}|${group}`;
      let t = tat.get(tk);
      if (!t) tat.set(tk, (t = { dept, group, eligible: 0, n: 0, clamped: 0, dropped: 0, bins: new Map() }));
      t.eligible += 1;
      if (!value) continue;
      if (value.kind === "dropped") {
        t.dropped += 1;
        continue;
      }
      t.n += 1;
      if (value.clamped) t.clamped += 1;
      t.bins.set(value.minutes, (t.bins.get(value.minutes) ?? 0) + 1);
    }
  }
  const groupOrder = [ALL_GROUP, ...TEST_GROUPS.map((g) => g.code)];
  const byDept = (a, b) => DEPTS.indexOf(a.dept) - DEPTS.indexOf(b.dept);
  return {
    headsRead: (raw.heads ?? []).length,
    recvHours,
    volume: [...volume.values()].sort((a, b) => byDept(a, b) || a.formId - b.formId),
    tat: [...tat.values()]
      .map(({ bins, ...t }) => ({ ...t, hist: [...bins.entries()].sort((a, b) => a[0] - b[0]) }))
      .sort((a, b) => byDept(a, b) || groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group)),
    items: (raw.items ?? [])
      .map((r) => ({
        dept: deptOf(r.dept),
        item: num(r.item),
        items: num(r.items),
        resulted: num(r.resulted),
        abnormal: num(r.abnormal),
        critical: num(r.critical),
      }))
      .filter((r) => r.items > 0)
      .sort((a, b) => byDept(a, b) || a.item - b.item),
    aborts: (raw.abort ?? [])
      .map((r) => ({ type: num(r.abort_type), orders: num(r.orders) }))
      .filter((r) => r.orders > 0)
      .sort((a, b) => a.type - b.type),
    reasons: (raw.reason ?? [])
      .map((r) => ({ type: num(r.reason_type), orders: num(r.orders), items: num(r.items) }))
      .filter((r) => r.items > 0)
      .sort((a, b) => a.type - b.type),
    income: (raw.income ?? [])
      .map((r) => ({
        ipd: flag(r.ipd),
        hipdata: String(r.hipdata ?? "").trim().slice(0, 10),
        items: num(r.items),
        amount: Math.round(num(r.amount) * 100) / 100,
      }))
      .filter((r) => r.items > 0)
      .sort((a, b) => Number(a.ipd) - Number(b.ipd) || a.hipdata.localeCompare(b.hipdata)),
  };
}

/** Hospital totals of a day (logs and dry runs; no figure per item or person). */
export function labDayTotals(agg) {
  const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
  const all = agg.tat.filter((t) => t.group === ALL_GROUP);
  const opd = all.find((t) => t.dept === "OPD");
  const hist = new Map();
  for (const [m, c] of opd?.hist ?? []) hist.set(m, c);
  const within60 = [...hist].reduce((n, [m, c]) => n + (m <= 60 ? c : 0), 0);
  return {
    headsRead: agg.headsRead,
    orders: sum(agg.volume, "orders"),
    items: sum(agg.volume, "items"),
    tatN: sum(all, "n"),
    tatDropped: sum(all, "dropped"),
    opdWithin60: opd && opd.n ? Math.round((within60 / opd.n) * 1000) / 10 : null,
    critical: sum(agg.items, "critical"),
    abnormal: sum(agg.items, "abnormal"),
    aborted: sum(agg.aborts, "orders"),
    incomeItems: sum(agg.income, "items"),
    incomeAmount: Math.round(sum(agg.income, "amount") * 100) / 100,
  };
}

/** "orders=… items=… tat n=… dropped=… opd<=60=…% critical=… aborted=… income=…" for log lines. */
export function labDayText(agg) {
  const t = labDayTotals(agg);
  return (
    `heads=${t.headsRead} orders=${t.orders} items=${t.items} tat n=${t.tatN} dropped=${t.tatDropped} ` +
    `opd<=60=${t.opdWithin60 ?? "-"}% critical=${t.critical} abnormal=${t.abnormal} aborted=${t.aborted} ` +
    `income items=${t.incomeItems} amount=${t.incomeAmount}`
  );
}

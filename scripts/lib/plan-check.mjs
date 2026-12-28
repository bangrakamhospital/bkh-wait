// Allow-list check of MariaDB EXPLAIN output (pure). Used before the heavy
// HOSxP queries of scripts/lib/hosxp-opd.mjs run. Anything that is not
// expected is refused: an unknown table or select type (e.g. DERIVED or
// MATERIALIZED, where a whole range would be materialised), a full table or
// index scan, a lookup that does not go through the visit (vn), an unknown
// Extra, a missing column, or too many estimated rows.
// Index names are not checked: only what the index is used for matters, so
// a renamed index does not stop the sync.
//
// Shapes as EXPLAIN shows them on the live server (MariaDB 10.11,
// 2026-12): the visits of some days (PRIMARY o, range / ref), then one
// DEPENDENT SUBQUERY per lookup, each by the visit (ref o.vn), and drugitems
// by the icode of opitemrece (lab_head lb, db/017, and lab_head lp, db/018: checked
// 2026-12-08, both ref on o.vn through the index on vn; xray_report xr and
// opitemrece sp, db/019: checked 2026-12-08 on 2025-10-15, 2026-12-04 and
// 2026-12-08, ref on o.vn through ix_ix_vn / ix_vn, 1-2 rows, "Using
// where"). After a server upgrade or a changed query,
// run EXPLAIN by hand (README "HOSxP query safety") and change them here
// deliberately.

/** Highest row estimate of one lookup by vn (normally 1 or 2). */
export const MAX_LOOKUP_ROWS = 50;
/**
 * Highest estimate of the visits per day of the outer scan. EXPLAIN on the
 * live server estimated up to about 2,300 a day (9,134 for 4 days); the
 * estimates change with the statistics, so the margin is large. A scan
 * that is not limited to the days estimates the whole table (millions).
 */
export const MAX_ROWS_PER_DAY = 6_000;

const BY_VISIT = /(^|\.)o\.vn(,|$)/; // e.g. "bkhosxp.o.vn" or "bkhosxp.o.vn,const"
const BY_ICODE = /(^|\.)r\.icode$/;

/** Plan of a query over the visits of `days` days and lookups per visit. */
const visitsPlan = (days, lookups) => ({ outerMaxRows: MAX_ROWS_PER_DAY * days, lookups });

/** ROUTE_SQL over `days` days: one lookup (t). */
export const routePlan = (days) => visitsPlan(days, [{ tables: ["t"], min: 1, max: 1 }]);

/**
 * VISITS_SQL (one day): lookups in ovst_service_time (t, s), rx (x), opitemrece (r), drugitems (di)
 * and exactly two in lab_head, each by the visit like the others: lb (has_lab, db/017) and
 * lp (lab_pending, db/018). db/019 (provincial groups) adds exactly one lookup in xray_report
 * (xr, has_xray) and one more in opitemrece (sp, has_special): both only `ref` on the visit.
 * db/020 (lab and X-ray turnaround) adds no lookup: lp and xr now return one state string each
 * (lab_state, xray_state) from the same single lookup by the visit (EXPLAIN checked 2026-12-09
 * on 2025-10-15, 2026-12-04 and 2026-12-08: unchanged).
 */
export const VISITS_PLAN = visitsPlan(1, [
  { tables: ["t", "s", "x", "r"], min: 4, max: 12 },
  { tables: ["di"], min: 1, max: 1, ref: BY_ICODE, types: ["eq_ref"] },
  { tables: ["lb"], min: 1, max: 1 },
  { tables: ["lp"], min: 1, max: 1 },
  { tables: ["xr"], min: 1, max: 1, types: ["ref"] },
  { tables: ["sp"], min: 1, max: 1, types: ["ref"] },
]);

/**
 * STD_SQL of scripts/lib/hosxp-opd-std.mjs (the province's standard query, db/022; one day):
 * exactly one lookup each in lab_head (lh), xray_head (xh, by its primary key vn), opitemrece (r),
 * ovst_service_time (t) and rx_dispenser_detail (x), all by the visit. db/025 adds exactly one lookup
 * in prscrpt_delivery (pd, by its unique index on vn: eq_ref, EXPLAIN checked 2026-12-21 on 2026-12-10);
 * the one opitemrece lookup (r) now returns the drug item and the special investigation together.
 */
export const STD_PLAN = visitsPlan(1, [
  { tables: ["pd"], min: 1, max: 1, types: ["eq_ref", "ref"] },
  { tables: ["lh"], min: 1, max: 1 },
  { tables: ["xh"], min: 1, max: 1 },
  { tables: ["r"], min: 1, max: 1, types: ["ref"] },
  { tables: ["t"], min: 1, max: 1, types: ["ref"] },
  { tables: ["x"], min: 1, max: 1, types: ["ref"] },
]);

const EXTRAS = new Set([
  "Using where",
  "Using index",
  "Using index condition",
  "Using temporary",
  "Using filesort",
  "Using rowid filter",
  "Rowid-ordered scan",
]);

/** "98" or "98 (10%)" (rowid filter) -> 98, else null. */
function rowEstimate(rows) {
  const m = /^(\d+)( \(\d+(\.\d+)?%\))?$/.exec(String(rows));
  return m ? Number(m[1]) : null;
}

/** A plan row -> problem code or null. */
function rowProblem(row, { types, ref, maxRows }) {
  // "ref|filter": the same access with a rowid filter
  if (!types.includes(String(row.type).replace(/\|filter$/, ""))) return "TYPE";
  if (typeof row.key !== "string" || row.key === "") return "KEY";
  if (ref && !(typeof row.ref === "string" && ref.test(row.ref))) return "REF";
  const n = rowEstimate(row.rows);
  if (n === null || n > maxRows) return "ROWS";
  const extras = String(row.Extra ?? "").split(";").map((x) => x.trim()).filter(Boolean);
  if (!extras.every((x) => EXTRAS.has(x))) return "EXTRA";
  return null;
}

/**
 * rows: EXPLAIN result; plan: routePlan(days) or VISITS_PLAN.
 * -> null (allowed) or a short reason: FORMAT, SHAPE, TYPE, KEY, REF, ROWS or EXTRA.
 */
export function planProblem(rows, plan) {
  if (!Array.isArray(rows) || rows.length === 0) return "FORMAT";
  for (const row of rows) {
    if (!row || typeof row !== "object") return "FORMAT";
    // Extra may be NULL (MariaDB sends NULL for none), but the column must be there
    for (const k of ["select_type", "table", "type", "rows", "Extra"]) if (!(k in row)) return "FORMAT";
    if (typeof row.table !== "string" || typeof row.select_type !== "string") return "FORMAT";
  }
  const [outer, ...rest] = rows;
  if (outer.select_type !== "PRIMARY" || outer.table !== "o") return "SHAPE";
  const p = rowProblem(outer, { types: ["range", "ref"], maxRows: plan.outerMaxRows });
  if (p) return p;
  const counts = plan.lookups.map(() => 0);
  for (const row of rest) {
    const i = plan.lookups.findIndex((l) => l.tables.includes(row.table));
    if (i < 0 || row.select_type !== "DEPENDENT SUBQUERY") return "SHAPE";
    counts[i] += 1;
    const l = plan.lookups[i];
    const q = rowProblem(row, { types: l.types ?? ["ref", "eq_ref"], ref: l.ref ?? BY_VISIT, maxRows: MAX_LOOKUP_ROWS });
    if (q) return q;
  }
  return plan.lookups.every((l, i) => counts[i] >= l.min && counts[i] <= l.max) ? null : "SHAPE";
}

// ---------------------------------------------------------------------------
// Lab dashboard (db/026, scripts/lib/hosxp-lab.mjs): statements of ONE day.
// Unlike the visit queries above, two of them are plain joins with GROUP BY
// (SIMPLE rows): lab_head of the day by its order-date index, then lab_order /
// lab_head_reason looked up by the order number (ref on h.lab_order_number),
// opitemrece of the day by its rxdate index with pttype by its primary key.
// lab_head_abort has no date index: it is small (~8,000 rows in 2026-12), so a
// full scan is allowed up to LAB_ABORT_MAX_ROWS. Shapes as EXPLAIN showed them
// on the live server (MariaDB 10.11, 2026-12-28).
// ---------------------------------------------------------------------------

/** Highest estimate of lab_head rows of one day (EXPLAIN: ~1,250 on a busy weekday). */
export const LAB_MAX_ORDERS_PER_DAY = 10_000;
/** Highest estimate of opitemrece rows of one rxdate (EXPLAIN estimated ~46,000; a day holds ~7,000). */
export const LAB_MAX_INCOME_ROWS_PER_DAY = 200_000;
/** Highest estimate of the full scan of lab_head_abort (~8,000 rows in 2026-12; grows ~4,000 a year). */
export const LAB_ABORT_MAX_ROWS = 100_000;

const BY_ORDER = /(^|\.)h\.lab_order_number$/;
const BY_PTTYPE = /(^|\.)r\.pttype$/;

/** lab_head of one day, the first row of a plan. */
const labHeadsOf = (selectType) => ({ table: "h", selectTypes: [selectType], types: ["ref", "range"], maxRows: LAB_MAX_ORDERS_PER_DAY });

/** HEADS_SQL: the day's orders, one lookup in lab_order (lo) per order by its number. */
export const LAB_HEADS_PLAN = [
  labHeadsOf("PRIMARY"),
  { table: "lo", selectTypes: ["DEPENDENT SUBQUERY"], types: ["ref", "eq_ref"], ref: BY_ORDER, maxRows: MAX_LOOKUP_ROWS },
];
/** ITEMS_SQL: the day's orders joined to their lab_order rows (lo) by the order number. */
export const LAB_ITEMS_PLAN = [
  labHeadsOf("SIMPLE"),
  { table: "lo", selectTypes: ["SIMPLE"], types: ["ref", "eq_ref"], ref: BY_ORDER, maxRows: MAX_LOOKUP_ROWS },
];
/** REASON_SQL: the day's orders joined to their lab_head_reason rows (r) by the order number. */
export const LAB_REASON_PLAN = [
  labHeadsOf("SIMPLE"),
  { table: "r", selectTypes: ["SIMPLE"], types: ["ref", "eq_ref"], ref: BY_ORDER, maxRows: MAX_LOOKUP_ROWS },
];
/** ABORT_SQL: the only full scan (small table, no date index). */
export const LAB_ABORT_PLAN = [{ table: "a", selectTypes: ["SIMPLE"], types: ["ALL", "range", "ref"], maxRows: LAB_ABORT_MAX_ROWS, noKey: true }];
/** INCOME_SQL: opitemrece of one rxdate (r), pttype (pt) by its primary key. */
export const LAB_INCOME_PLAN = [
  { table: "r", selectTypes: ["SIMPLE"], types: ["ref", "range"], maxRows: LAB_MAX_INCOME_ROWS_PER_DAY },
  { table: "pt", selectTypes: ["SIMPLE"], types: ["eq_ref"], ref: BY_PTTYPE, maxRows: 1 },
];

/**
 * rows: EXPLAIN result; plan: one of LAB_*_PLAN (expected rows in order: the
 * first is the driving table). Every row must be the expected table, select
 * type and access type, use a key (except noKey), be looked up by the
 * expected column, stay under its row estimate and have only known Extra
 * values. -> null (allowed) or FORMAT, SHAPE, TYPE, KEY, REF, ROWS or EXTRA.
 */
export function labPlanProblem(rows, plan) {
  if (!Array.isArray(rows) || rows.length === 0) return "FORMAT";
  for (const row of rows) {
    if (!row || typeof row !== "object") return "FORMAT";
    for (const k of ["select_type", "table", "type", "rows", "Extra"]) if (!(k in row)) return "FORMAT";
    if (typeof row.table !== "string" || typeof row.select_type !== "string") return "FORMAT";
  }
  if (rows.length !== plan.length) return "SHAPE";
  for (let i = 0; i < plan.length; i++) {
    const row = rows[i];
    const p = plan[i];
    if (row.table !== p.table || !p.selectTypes.includes(row.select_type)) return "SHAPE";
    if (p.noKey) {
      if (!p.types.includes(String(row.type).replace(/\|filter$/, ""))) return "TYPE";
      const n = rowEstimate(row.rows);
      if (n === null || n > p.maxRows) return "ROWS";
      const extras = String(row.Extra ?? "").split(";").map((x) => x.trim()).filter(Boolean);
      if (!extras.every((x) => EXTRAS.has(x))) return "EXTRA";
      continue;
    }
    const q = rowProblem(row, { types: p.types, ref: p.ref ?? null, maxRows: p.maxRows });
    if (q) return q;
  }
  return null;
}

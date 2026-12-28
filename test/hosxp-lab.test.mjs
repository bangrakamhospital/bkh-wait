// Unit tests of the lab day aggregation (scripts/lib/hosxp-lab.mjs) and its
// plan check (scripts/lib/plan-check.mjs labPlanProblem). Synthetic rows only
// (no hospital figures, no identifiers).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { aggregateLabDay, groupsOf, labDayTotals, MAX_TAT_MIN, parseItems, tatValue } from "../scripts/lib/hosxp-lab.mjs";
import { LAB_ABORT_PLAN, LAB_HEADS_PLAN, LAB_INCOME_PLAN, LAB_ITEMS_PLAN, labPlanProblem } from "../scripts/lib/plan-check.mjs";
import { labHeadRow } from "./fixtures.mjs";

describe("parseItems / groupsOf / tatValue", () => {
  it("parses the item lookup, also as a Buffer", () => {
    assert.deepEqual(parseItems("34|5"), { count: 34, codes: [5] });
    assert.deepEqual(parseItems(Buffer.from("8|77,78,240")), { count: 8, codes: [77, 78, 240] });
    assert.deepEqual(parseItems("0|"), { count: 0, codes: [] });
    assert.deepEqual(parseItems(null), { count: 0, codes: [] });
  });

  it("maps key items to test groups, ALL first, each group once", () => {
    assert.deepEqual(groupsOf([]), ["ALL"]);
    assert.deepEqual(groupsOf([78, 77, 240, 241]), ["ALL", "RENAL", "ELYTE"]);
    assert.deepEqual(groupsOf([5, 999]), ["ALL", "CBC"]);
  });

  it("clamps small negative values to 0 and drops absurd ones", () => {
    assert.equal(tatValue(null), null);
    assert.deepEqual(tatValue(42), { kind: "kept", minutes: 42, clamped: false });
    assert.deepEqual(tatValue(-5), { kind: "kept", minutes: 0, clamped: true });
    assert.deepEqual(tatValue(-60), { kind: "kept", minutes: 0, clamped: true });
    assert.deepEqual(tatValue(-61), { kind: "dropped" });
    assert.deepEqual(tatValue(MAX_TAT_MIN), { kind: "kept", minutes: MAX_TAT_MIN, clamped: false });
    assert.deepEqual(tatValue(MAX_TAT_MIN + 1), { kind: "dropped" });
  });
});

describe("aggregateLabDay", () => {
  const raw = {
    heads: [
      labHeadRow({ tat_min: 30 }), // OPD chemistry, renal
      labHeadRow({ tat_min: 70 }),
      labHeadRow({ tat_min: -3 }), // clamped
      labHeadRow({ tat_min: 2000 }), // dropped
      labHeadRow({ confirmed: 0, tat_min: null }), // pending: eligible, not measured
      labHeadRow({ form_id: 12, items: "34|5", recv_hour: 9, tat_min: 20 }), // CBC
      labHeadRow({ dept: "ER", tat_min: 15, recv_hour: 23 }),
      labHeadRow({ form_id: 3, items: "2|", tat_min: 4000 }), // external lab: volume only
      labHeadRow({ form_id: 21, items: "0|" }), // master: left out
      labHeadRow({ received: 0, recv_same_day: null, recv_hour: null, tat_min: null }),
      labHeadRow({ recv_same_day: 0, recv_hour: 10, tat_min: 50 }), // received next day: not in the heatmap
    ],
    items: [
      { dept: "OPD", item: 78, items: 9, resulted: 8, abnormal: 3, critical: 1 },
      { dept: "ER", item: 78, items: 1, resulted: 1, abnormal: 0, critical: 0 },
    ],
    abort: [
      { abort_type: 1, orders: 2 },
      { abort_type: 0, orders: 1 },
    ],
    reason: [{ reason_type: 2, orders: 1, items: 3 }],
    income: [
      { ipd: 0, hipdata: "UCS", items: 10, amount: "1500.50" },
      { ipd: 1, hipdata: "", items: 2, amount: 200 },
    ],
  };
  const agg = aggregateLabDay(raw);

  it("counts orders and items without the master", () => {
    assert.equal(agg.headsRead, 11);
    const t = labDayTotals(agg);
    assert.equal(t.orders, 10);
    assert.equal(t.items, 8 * 8 + 34 + 2);
    const ext = agg.volume.find((v) => v.formId === 3);
    assert.deepEqual(ext, { dept: "OPD", formId: 3, orders: 1, items: 2, received: 1, confirmed: 1 });
  });

  it("builds TAT histograms per department and group", () => {
    const all = agg.tat.find((t) => t.dept === "OPD" && t.group === "ALL");
    // OPD chemistry x7 + CBC x1 (external lab not eligible): 1 dropped, 1 pending, 1 not received
    assert.equal(all.eligible, 8);
    assert.equal(all.dropped, 1);
    assert.equal(all.n, 5);
    assert.equal(all.clamped, 1);
    assert.deepEqual(all.hist, [[0, 1], [20, 1], [30, 1], [50, 1], [70, 1]]);
    const cbc = agg.tat.find((t) => t.dept === "OPD" && t.group === "CBC");
    assert.deepEqual(cbc.hist, [[20, 1]]);
    const renal = agg.tat.find((t) => t.dept === "OPD" && t.group === "RENAL");
    assert.equal(renal.n, 4);
    const er = agg.tat.find((t) => t.dept === "ER" && t.group === "ALL");
    assert.deepEqual(er.hist, [[15, 1]]);
    assert.equal(agg.tat[0].dept, "OPD");
    assert.equal(agg.tat[0].group, "ALL");
  });

  it("puts same-day receipts into their hour", () => {
    assert.equal(agg.recvHours.length, 24);
    assert.equal(agg.recvHours[23], 1);
    assert.equal(agg.recvHours[9], 7, "received on the order day, also pending and external orders");
    assert.equal(agg.recvHours[10], 0);
    assert.equal(agg.recvHours.reduce((a, b) => a + b, 0), 8);
  });

  it("keeps items, aborts, reasons and income", () => {
    assert.equal(agg.items.length, 2);
    assert.deepEqual(agg.aborts, [
      { type: 0, orders: 1 },
      { type: 1, orders: 2 },
    ]);
    assert.deepEqual(agg.reasons, [{ type: 2, orders: 1, items: 3 }]);
    assert.deepEqual(agg.income, [
      { ipd: false, hipdata: "UCS", items: 10, amount: 1500.5 },
      { ipd: true, hipdata: "", items: 2, amount: 200 },
    ]);
  });
});

describe("labPlanProblem", () => {
  const row = (over) => ({ id: 1, select_type: "SIMPLE", table: "h", type: "ref", key: "ix_order_date", ref: "const", rows: "1200", Extra: "", ...over });

  it("accepts the shapes seen on the live server", () => {
    assert.equal(
      labPlanProblem(
        [row({ select_type: "PRIMARY" }), row({ id: 2, select_type: "DEPENDENT SUBQUERY", table: "lo", key: "PRIMARY", ref: "bkhosxp.h.lab_order_number", rows: "3", Extra: "Using index" })],
        LAB_HEADS_PLAN,
      ),
      null,
    );
    assert.equal(
      labPlanProblem(
        [row({ Extra: "Using temporary; Using filesort" }), row({ table: "lo", key: "lab_order_number", ref: "bkhosxp.h.lab_order_number", rows: "5", Extra: "Using index" })],
        LAB_ITEMS_PLAN,
      ),
      null,
    );
    assert.equal(labPlanProblem([row({ table: "a", type: "ALL", key: null, ref: null, rows: "8189", Extra: "Using where; Using temporary; Using filesort" })], LAB_ABORT_PLAN), null);
    assert.equal(
      labPlanProblem(
        [row({ table: "r", key: "ix_rxdate", rows: "46060", Extra: "Using where; Using temporary; Using filesort" }), row({ table: "pt", type: "eq_ref", key: "PRIMARY", ref: "bkhosxp.r.pttype", rows: "1", Extra: "Using where" })],
        LAB_INCOME_PLAN,
      ),
      null,
    );
  });

  it("refuses full scans, other join orders, lookups not by the order and too many rows", () => {
    const lo = row({ table: "lo", key: "lab_order_number", ref: "bkhosxp.h.lab_order_number", rows: "5" });
    assert.equal(labPlanProblem([row({ type: "ALL", key: null }), lo], LAB_ITEMS_PLAN), "TYPE");
    assert.equal(labPlanProblem([lo, row()], LAB_ITEMS_PLAN), "SHAPE");
    assert.equal(labPlanProblem([row(), { ...lo, ref: "bkhosxp.h.vn" }], LAB_ITEMS_PLAN), "REF");
    assert.equal(labPlanProblem([row({ rows: "500000" }), lo], LAB_ITEMS_PLAN), "ROWS");
    assert.equal(labPlanProblem([row(), lo, row({ table: "x" })], LAB_ITEMS_PLAN), "SHAPE");
    assert.equal(labPlanProblem([row({ select_type: "DERIVED" }), lo], LAB_ITEMS_PLAN), "SHAPE");
    assert.equal(labPlanProblem([row({ Extra: "Using join buffer (flat, BNL join)" }), lo], LAB_ITEMS_PLAN), "EXTRA");
    assert.equal(labPlanProblem([row({ table: "a", type: "ALL", key: null, rows: "900000" })], LAB_ABORT_PLAN), "ROWS");
    assert.equal(labPlanProblem([], LAB_ABORT_PLAN), "FORMAT");
  });
});

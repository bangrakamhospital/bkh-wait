// Unit tests of the province's standard query per visit (scripts/lib/hosxp-opd-std.mjs)
// and its plan check. Synthetic rows only (no hospital figures, no identifiers).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { aggregateStdSpclty, SPCLTY_MEASURES, stdVisit, stdVisitToday } from "../scripts/lib/hosxp-opd-std.mjs";
import { planProblem, STD_PLAN } from "../scripts/lib/plan-check.mjs";
import { stdRow } from "./fixtures.mjs";

describe("stdVisit", () => {
  it("computes the province's waits (txt) and equal manual waits without a delivery", () => {
    const v = stdVisit(stdRow());
    assert.equal(v.hasDrug, true);
    assert.equal(v.screen, 600);
    assert.equal(v.doctor, 1200);
    assert.equal(v.drug, 1800);
    assert.equal(v.total, 4800);
    assert.equal(v.drugM, 1800);
    assert.equal(v.totalM, 4800);
    assert.equal(v.spclty, "01");
    assert.equal(v.special, false);
    assert.equal(v.admitted, false);
    assert.equal(v.delivery, false);
  });

  it("counts a delivered drug as 0 min in the manual variant only", () => {
    const v = stdVisit(stdRow({ delivery: 1 }));
    assert.equal(v.delivery, true);
    assert.equal(v.drug, 1800, "txt keeps the dispensing time");
    assert.equal(v.total, 4800);
    assert.equal(v.drugM, 0);
    assert.equal(v.totalM, 31800 - 28800);
  });

  it("delivery without a doctor end leaves the manual drug wait NULL", () => {
    const v = stdVisit(stdRow({ delivery: 1, st: "28800|29400|30000||" }));
    assert.equal(v.drugM, null);
    assert.equal(v.totalM, null);
  });

  it("has no drug unless the visit is closed (the province's CASE)", () => {
    const v = stdVisit(stdRow({ closed: 0 }));
    assert.equal(v.hasDrug, false);
    assert.equal(v.drug, 0, "rx = end_doctor");
    assert.equal(v.total, 31800 - 28800);
  });

  it("reads the drug item and the special investigation of the one opitemrece lookup", () => {
    assert.equal(stdVisit(stdRow({ items: "0|1" })).special, true);
    assert.equal(stdVisit(stdRow({ items: "0|1" })).hasDrug, false);
    const none = stdVisit(stdRow({ items: null }));
    assert.equal(none.hasDrug, false);
    assert.equal(none.special, false);
    assert.equal(stdVisit(stdRow({ items: "|0" })).hasDrug, false, "no opitemrece row");
  });

  it("flags admitted visits", () => {
    assert.equal(stdVisit(stdRow({ admitted: 1 })).admitted, true);
  });

  it("today: drug and total of both variants only of closed visits", () => {
    const open = stdVisitToday(stdVisit(stdRow({ closed: 0, delivery: 1 })));
    assert.deepEqual([open.drug, open.total, open.drugM, open.totalM], [null, null, null, null]);
    assert.equal(open.screen, 600);
    const closed = stdVisit(stdRow());
    assert.equal(stdVisitToday(closed), closed);
  });
});

describe("aggregateStdSpclty", () => {
  const spclties = new Map([
    ["01", "อายุรกรรม"],
    ["12", "ฉุกเฉิน"],
  ]);

  it("groups by period, spclty and the five flags, only spclty codes of the table", () => {
    const visits = [
      stdVisit(stdRow()),
      stdVisit(stdRow({ delivery: 1 })),
      stdVisit(stdRow({ admitted: 1 })),
      stdVisit(stdRow({ spclty: "12", am: 0, appt: 1, lab_xray: 1, items: "1|1" })),
      stdVisit(stdRow({ spclty: "" })),
      stdVisit(stdRow({ spclty: "77" })),
    ];
    const agg = aggregateStdSpclty(visits, spclties);
    assert.equal(agg.read, 6);
    assert.equal(agg.included, 4);
    assert.equal(agg.closed, 4);
    assert.equal(agg.groups.length, 4);
    // sorted by spclty, period, then appt, labXray, special, admitted, delivery
    const [plain, delivered, admitted, er] = agg.groups;
    assert.deepEqual(
      [plain.spclty, plain.period, plain.appt, plain.labXray, plain.special, plain.admitted, plain.delivery, plain.visits],
      ["01", "AM", false, false, false, false, false, 1],
    );
    assert.equal(admitted.admitted, true);
    assert.equal(delivered.delivery, true);
    assert.deepEqual(delivered.drug, { n: 1, sec: 1800, neg: 0 });
    assert.deepEqual(delivered.drugM, { n: 1, sec: 0, neg: 0 });
    assert.deepEqual([er.spclty, er.period, er.appt, er.labXray, er.special], ["12", "PM", true, true, true]);
    for (const m of SPCLTY_MEASURES) assert.ok(m in er, m);
  });

  it("counts negative values and skips NULL ones", () => {
    const visits = [stdVisit(stdRow({ st: "30000|29400|30000|31200|31800" })), stdVisit(stdRow({ st: "28800||||" }))];
    const g = aggregateStdSpclty(visits, spclties).groups[0];
    assert.equal(g.visits, 2);
    assert.deepEqual(g.screen, { n: 1, sec: -600, neg: 1 });
  });
});

describe("STD_PLAN", () => {
  const row = (table, type, extra = "") => ({
    select_type: table === "o" ? "PRIMARY" : "DEPENDENT SUBQUERY",
    table,
    type,
    key: "ix",
    ref: table === "o" ? "const" : "bkhosxp.o.vn",
    rows: "1",
    Extra: extra,
  });
  const plan = [row("o", "ref"), row("x", "ref"), row("t", "ref"), row("r", "ref"), row("xh", "eq_ref"), row("lh", "ref"), row("pd", "eq_ref")];

  it("accepts the shape with the prscrpt_delivery lookup", () => {
    assert.equal(planProblem(plan, STD_PLAN), null);
  });

  it("refuses the shape without it, or with a scan of it", () => {
    assert.equal(planProblem(plan.slice(0, -1), STD_PLAN), "SHAPE");
    assert.equal(planProblem([...plan.slice(0, -1), row("pd", "ALL")], STD_PLAN), "TYPE");
  });
});

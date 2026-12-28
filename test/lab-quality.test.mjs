// Pure parts of the lab quality section (src/lib/lab/quality.ts): formulas,
// validation of the entry forms and the permission rule. Synthetic numbers only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  biasPct,
  canEditLabQuality,
  cvPct,
  eqaStatus,
  iqcAcceptedPct,
  isMonthKey,
  parseEqaInput,
  parseIqcInput,
  parsePrincipal,
  parseProgramInput,
  parseTestInput,
  sigmaOf,
  sigmaRating,
  summarizeTest,
  westgardRule,
} from "../src/lib/lab/quality.ts";
import { qualityRange } from "../src/lib/lab/quality-read.ts";

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

describe("formulas", () => {
  it("CV and bias", () => {
    close(cvPct(2, 100), 2);
    assert.equal(cvPct(1, 0), null);
    close(biasPct(103, 100), 3);
    close(biasPct(97, 100), -3);
    assert.equal(biasPct(97, 100, 1.5), 1.5, "entered bias wins");
    assert.equal(biasPct(5, 0), null);
  });

  it("sigma, rating and Westgard rule", () => {
    close(sigmaOf(10, 2, 1), 8);
    close(sigmaOf(10, -2, 2), 4); // |bias|
    assert.equal(sigmaOf(10, 1, 0), null);
    assert.equal(sigmaOf(10, 1, null), null);
    close(sigmaOf(4, 6, 1), -2); // bias beyond TEa is negative
    assert.deepEqual([6, 5.9, 4, 3.99, 3, 2.9, -1].map(sigmaRating), ["world", "good", "good", "fair", "fair", "poor", "poor"]);
    assert.equal(sigmaRating(null), null);
    assert.match(westgardRule(6.5), /^1-3s \(N=2, R=1\)$/);
    assert.match(westgardRule(4.2), /4-1s/);
    assert.match(westgardRule(2), /Multirule/);
    assert.equal(westgardRule(null), "-");
  });

  it("per-test summary averages CV and |bias| over levels", () => {
    const s = summarizeTest(10, [
      { obsMean: 100, obsSd: 2, targetMean: 102, biasPct: null }, // cv 2, bias -1.96
      { obsMean: 200, obsSd: 2, targetMean: 196, biasPct: null }, // cv 1, bias +2.04
    ]);
    close(s.cv, 1.5);
    close(s.bias, (200 / 102 + 400 / 196) / 2, 1e-9); // mean of |bias|, not cancelled
    close(s.sigma, (10 - s.bias) / 1.5);
    assert.equal(s.n, 2);
    assert.deepEqual(summarizeTest(10, []), { cv: null, bias: null, sigma: null, n: 0 });
  });

  it("IQC accepted and EQA status", () => {
    assert.equal(iqcAcceptedPct(200, 3), 98.5);
    assert.equal(iqcAcceptedPct(0, 0), null);
    assert.equal(eqaStatus(96, 95, 80), "pass");
    assert.equal(eqaStatus(95, 95, 80), "pass");
    assert.equal(eqaStatus(80, 95, 80), "warn");
    assert.equal(eqaStatus(79.9, 95, 80), "fail");
    assert.equal(eqaStatus(null, 95, 80), null);
  });

  it("quality range of a period", () => {
    assert.deepEqual(qualityRange({ mode: "month", from: "2026-02-03", to: "2026-02-20", fyBE: 2569 }), { from: "2026-02-01", to: "2026-02-28" });
    assert.deepEqual(qualityRange({ mode: "fy", from: "2025-10-05", to: "2026-01-10", fyBE: 2569 }), { from: "2025-10-01", to: "2026-09-30" });
    assert.deepEqual(qualityRange({ mode: "range", from: "2026-01-03", to: "2026-01-09", fyBE: 2569 }), { from: "2026-01-03", to: "2026-01-09" });
  });
});

describe("validation", () => {
  const iqc = { testId: 1, level: 2, month: "2026-11", targetMean: 100, targetSd: 2.5, obsMean: "101.5", obsSd: 2, nRuns: 30, nRejected: 1, note: " ok " };

  it("accepts a valid IQC row (numeric strings, optional fields empty)", () => {
    const r = parseIqcInput({ ...iqc, v13s: "", biasPct: null });
    assert.equal(r.ok, true);
    assert.equal(r.value.obsMean, 101.5);
    assert.equal(r.value.v13s, null);
    assert.equal(r.value.biasPct, null);
    assert.equal(r.value.note, "ok");
  });

  it("refuses bad IQC rows", () => {
    const bad = (over, re) => {
      const r = parseIqcInput({ ...iqc, ...over });
      assert.equal(r.ok, false, JSON.stringify(over));
      if (re) assert.match(r.error, re);
    };
    bad({ month: "2026-13" }, /YYYY-MM/);
    bad({ month: "2026-1" });
    bad({ level: 4 });
    bad({ obsSd: 0 }, /มากกว่า 0/);
    bad({ targetSd: -1 });
    bad({ obsMean: -1 }, /ไม่น้อยกว่า 0/);
    bad({ nRejected: 31 }, /ไม่เกินจำนวนรอบ/);
    bad({ nRuns: 0 });
    bad({ nRuns: 2.5 }, /จำนวนเต็ม/);
    bad({ v22s: -1 });
    bad({ obsMean: "1e3" }, /ตัวเลข/);
    bad({ obsMean: undefined }, /กรุณากรอก/);
    bad({ extra: 1 }, /ไม่ถูกต้อง/);
  });

  it("EQA rounds", () => {
    const eqa = { programId: 1, roundLabel: "รอบ 1", roundDate: "2026-11-15", nAnalytes: 10, nAcceptable: 9 };
    assert.equal(parseEqaInput(eqa).ok, true);
    assert.equal(parseEqaInput({ ...eqa, id: 5 }).ok, true, "id is allowed (edit)");
    assert.equal(parseEqaInput({ ...eqa, nAcceptable: 11 }).ok, false);
    assert.equal(parseEqaInput({ ...eqa, roundDate: "2026-02-30" }).ok, false);
    assert.equal(parseEqaInput({ ...eqa, roundLabel: "  " }).ok, false);
    assert.equal(parseEqaInput({ ...eqa, nAnalytes: 0 }).ok, false);
  });

  it("masters and principals", () => {
    const t = parseTestInput({ code: "glu", name: "Glucose", teaPct: 8 });
    assert.equal(t.ok, true);
    assert.equal(t.value.code, "GLU");
    assert.equal(t.value.active, true);
    assert.equal(parseTestInput({ code: "G LU", name: "x", teaPct: 8 }).ok, false);
    assert.equal(parseTestInput({ code: "GLU", name: "x", teaPct: 0 }).ok, false);
    assert.equal(parseTestInput({ code: "GLU", name: "x", teaPct: 8, active: "yes" }).ok, false);
    const p = parseProgramInput({ name: "เคมี" });
    assert.deepEqual([p.value.targetPct, p.value.warnPct], [95, 80]);
    assert.equal(parseProgramInput({ name: "x", targetPct: 70, warnPct: 80 }).ok, false);
    assert.equal(parsePrincipal("sso:abc").ok, true);
    assert.equal(parsePrincipal("labuser").ok, true);
    assert.equal(parsePrincipal("code:ac-xxxxxxxxxxxx").ok, false);
    assert.equal(parsePrincipal("a b").ok, false);
    assert.equal(parsePrincipal("").ok, false);
    assert.equal(isMonthKey("2026-00"), false);
  });
});

describe("permission", () => {
  it("admin always, staff only when listed, partner never", () => {
    assert.equal(canEditLabQuality("admin", false), true);
    assert.equal(canEditLabQuality("staff", false), false);
    assert.equal(canEditLabQuality("staff", true), true);
    assert.equal(canEditLabQuality("partner", true), false);
    assert.equal(canEditLabQuality(null, true), false);
  });
});

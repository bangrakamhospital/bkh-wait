// Pure parts of the lab dashboard (src/lib/lab/stats.ts, period.ts).
// Synthetic values only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fiscalRange, fiscalYearOf, monthsOf, periodQuery, resolveLabPeriod } from "../src/lib/lab/period.ts";
import { buildHeatmap, histMedian, histPercentile, histWithin, pct, pttypeGroupOf, toHistogram } from "../src/lib/lab/stats.ts";

describe("histogram statistics", () => {
  const h = toHistogram([
    { m: 30, c: 2 },
    { m: 10, c: 1 },
    { m: 90, c: 1 },
    { m: 30, c: 0 },
  ]); // 10, 30, 30, 90

  it("sorts and merges", () => {
    assert.deepEqual(h, [[10, 1], [30, 2], [90, 1]]);
  });

  it("median, percentile and within target", () => {
    assert.equal(histMedian(h), 30);
    assert.equal(histMedian([[10, 1], [20, 1]]), 15);
    assert.equal(histMedian([[5, 3]]), 5);
    assert.equal(histMedian([]), null);
    assert.equal(histPercentile(h, 0.9), 90);
    assert.equal(histPercentile(h, 0.5), 30);
    assert.equal(histPercentile([], 0.9), null);
    assert.equal(histWithin(h, 30), 3);
    assert.equal(histWithin(h, 9), 0);
    assert.equal(pct(3, 4), 75);
    assert.equal(pct(1, 3), 33.3);
    assert.equal(pct(1, 0), null);
  });

  it("heatmap averages per weekday", () => {
    // 2026-01-05 and 2026-01-12 are Mondays, 2026-01-06 a Tuesday
    const hours = (h9) => Array.from({ length: 24 }, (_, i) => (i === 9 ? h9 : 0));
    const m = buildHeatmap([
      { day: "2026-01-05", hours: hours(10) },
      { day: "2026-01-12", hours: hours(20) },
      { day: "2026-01-06", hours: hours(5) },
    ]);
    assert.deepEqual(m.days, [2, 1, 0, 0, 0, 0, 0]);
    assert.equal(m.avg[0][9], 15);
    assert.equal(m.avg[1][9], 5);
    assert.equal(m.max, 15);
  });

  it("groups schemes as bkh-kpi", () => {
    assert.equal(pttypeGroupOf("UCS").code, "UC");
    assert.equal(pttypeGroupOf("SSI").code, "SSS");
    assert.equal(pttypeGroupOf("").code, "OTHER");
  });
});

describe("lab period", () => {
  const min = "2025-10-01";
  const max = "2026-12-27";

  it("fiscal years", () => {
    assert.equal(fiscalYearOf("2026-09-30"), 2569);
    assert.equal(fiscalYearOf("2026-10-01"), 2570);
    assert.deepEqual(fiscalRange(2570), { from: "2026-10-01", to: "2027-09-30" });
    assert.deepEqual(monthsOf("2025-11-15", "2026-02-01"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("defaults to the newest month, cut to the data", () => {
    const { period, notice } = resolveLabPeriod({}, min, max);
    assert.equal(notice, null);
    assert.deepEqual(period, { mode: "month", from: "2026-12-01", to: "2026-12-27", fyBE: 2570, fyFrom: "2026-10-01", fyTo: "2026-12-27" });
  });

  it("a month of a fiscal year, the whole year, a range", () => {
    assert.equal(resolveLabPeriod({ fy: "2569", month: "2026-03" }, min, max).period.from, "2026-03-01");
    const fy = resolveLabPeriod({ fy: "2569", month: "" }, min, max).period;
    assert.deepEqual([fy.mode, fy.from, fy.to], ["fy", "2025-10-01", "2026-09-30"]);
    // a month of another fiscal year with ?fy= -> that whole fiscal year
    assert.equal(resolveLabPeriod({ fy: "2569", month: "2026-11" }, min, max).period.mode, "fy");
    const r = resolveLabPeriod({ from: "2025-09-01", to: "2025-10-10" }, min, max).period;
    assert.deepEqual([r.mode, r.from, r.to, r.fyBE], ["range", "2025-10-01", "2025-10-10", 2569]);
  });

  it("bad values give the default and a notice", () => {
    for (const params of [{ from: "2026-01-10", to: "2026-01-01" }, { from: "x", to: "2026-01-01" }, { fy: "2500" }, { month: "2026-13" }, { from: "2024-01-01", to: "2026-01-01" }]) {
      const { period, notice } = resolveLabPeriod(params, min, max);
      assert.ok(notice, JSON.stringify(params));
      assert.equal(period.from, "2026-12-01");
    }
  });

  it("links keep the period", () => {
    const p = resolveLabPeriod({ fy: "2569", month: "2026-03" }, min, max).period;
    assert.equal(periodQuery(p, "tat"), "fy=2569&month=2026-03&tab=tat");
    assert.equal(periodQuery({ ...p, mode: "range" }), "from=2026-03-01&to=2026-03-31");
  });
});

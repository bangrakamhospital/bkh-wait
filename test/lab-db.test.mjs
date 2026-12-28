// db/026 end to end on PGlite: the lab worker's write (scripts/lib/lab-write.mjs)
// and the web app's read (src/lib/lab/read.ts). Synthetic days only (no
// hospital figures, no identifiers).
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { aggregateLabDay } from "../scripts/lib/hosxp-lab.mjs";
import { hasLabTables, labDaysToCompute, LAB_SETTLE_DAYS, withLabLock, writeLabDay } from "../scripts/lib/lab-write.mjs";
import { loadLabDashboard, readLabLimits } from "../src/lib/lab/read.ts";
import { labHeadRow } from "./fixtures.mjs";
import { migratedDb, pgClient, queryable } from "./pg.mjs";

/** n copies of a synthetic HEADS_SQL row. */
const many = (n, over) => Array.from({ length: n }, () => labHeadRow(over));

/**
 * A synthetic day: 20 OPD chemistry orders reported after 10..48 min (2 min
 * steps) and 6 after 70 min, 3 ER orders, 1 IPD CBC; items and results;
 * 2 cancelled orders; income of two schemes.
 */
function syntheticDay() {
  const heads = [
    ...Array.from({ length: 20 }, (_, i) => labHeadRow({ tat_min: 10 + 2 * i, recv_hour: 8 + (i % 3) })),
    ...many(6, { tat_min: 70, recv_hour: 13 }),
    ...many(3, { dept: "ER", tat_min: 12, recv_hour: 22 }),
    labHeadRow({ dept: "IPD", form_id: 12, items: "34|5", tat_min: 25, recv_hour: 6 }),
  ];
  return {
    heads,
    items: [
      { dept: "OPD", item: 78, items: 26, resulted: 26, abnormal: 10, critical: 2 },
      { dept: "OPD", item: 76, items: 26, resulted: 26, abnormal: 7, critical: 0 },
      { dept: "ER", item: 78, items: 3, resulted: 3, abnormal: 1, critical: 1 },
    ],
    abort: [
      { abort_type: 1, orders: 1 },
      { abort_type: 3, orders: 1 },
    ],
    reason: [{ reason_type: 1, orders: 2, items: 2 }],
    income: [
      { ipd: 0, hipdata: "UCS", items: 40, amount: 4000 },
      { ipd: 1, hipdata: "OFC", items: 5, amount: 750.25 },
    ],
  };
}

const labels = new Map([
  ["item", new Map([[78, "Creatinine"], [76, "Glucose (FBS)"]])],
  ["form", new Map([[16, "03 - CHEMISTRY"], [12, "01 - HEMOTOLOGY"]])],
  ["abort", new Map([[1, "สั่งซ้ำ"], [3, "สั่งผิด"]])],
  ["reason", new Map([[1, "แพทย์ยืนยันสั่งซ้ำ"]])],
]);

const write = (db, day, agg, names = labels) => withLabLock(pgClient(db), (c) => writeLabDay(c, day, agg, names, "backfill"));

describe("db/026 lab dashboard", () => {
  let db;
  const agg = aggregateLabDay(syntheticDay());

  before(async () => {
    db = await migratedDb();
  });

  it("is detected; empty before the first day", async () => {
    assert.equal(await hasLabTables(pgClient(db)), true);
    assert.equal(await readLabLimits(queryable(db)), null);
    const empty = await loadLabDashboard(queryable(db), {});
    assert.equal(empty.status, "empty");
  });

  it("writes a day and replaces it (not doubled)", async () => {
    await write(db, "2026-01-05", agg);
    await write(db, "2026-01-05", agg);
    const [v] = (await db.query("SELECT sum(orders)::int AS o, sum(items)::int AS i FROM lab_day_volume WHERE day = '2026-01-05'")).rows;
    assert.deepEqual(v, { o: 30, i: 29 * 8 + 34 });
    const [t] = (await db.query("SELECT n, clamped, dropped, cardinality(minutes) AS bins FROM lab_day_tat WHERE day = '2026-01-05' AND dept = 'OPD' AND test_group = 'ALL'")).rows;
    assert.deepEqual(t, { n: 26, clamped: 0, dropped: 0, bins: 21 });
    const names = (await db.query("SELECT count(*)::int AS n FROM lab_label")).rows[0];
    assert.equal(names.n, 7);
  });

  it("refuses a histogram that does not add up", async () => {
    const bad = structuredClone(agg);
    bad.tat[0].n += 1;
    await assert.rejects(write(db, "2026-01-06", bad), /histogram/);
    const left = (await db.query("SELECT count(*)::int AS n FROM lab_day WHERE day = '2026-01-06'")).rows[0];
    assert.equal(left.n, 0, "rolled back");
  });

  it("lists missing and unsettled days for the worker", async () => {
    // 2026-01-05 was computed now (long after it settled); 01-06 and 01-07 are missing
    assert.deepEqual(await labDaysToCompute(pgClient(db), "2026-01-05", "2026-01-07"), ["2026-01-06", "2026-01-07"]);
    assert.deepEqual(await labDaysToCompute(pgClient(db), "2026-01-05", "2026-01-05", { redo: true }), ["2026-01-05"]);
    // computed on the day itself: not settled yet
    await db.query("UPDATE lab_day SET computed_at = '2026-01-05 23:00+07' WHERE day = '2026-01-05'");
    assert.deepEqual(await labDaysToCompute(pgClient(db), "2026-01-05", "2026-01-05"), ["2026-01-05"]);
    await db.query(`UPDATE lab_day SET computed_at = '2026-01-${String(5 + LAB_SETTLE_DAYS).padStart(2, "0")} 00:00+07' WHERE day = '2026-01-05'`);
    assert.deepEqual(await labDaysToCompute(pgClient(db), "2026-01-05", "2026-01-05"), []);
    assert.deepEqual(await labDaysToCompute(pgClient(db), "2026-01-05", "2026-01-05", { settle: false }), []);
  });

  it("reads the dashboard of a month", async () => {
    await write(db, "2026-01-06", agg, null);
    const res = await loadLabDashboard(queryable(db), { month: "2026-01", tab: "tat" });
    assert.equal(res.status, "ok");
    const d = res.data;
    assert.equal(d.tab, "tat");
    assert.deepEqual([d.period.from, d.period.to, d.period.fyBE], ["2026-01-05", "2026-01-06", 2569]);
    const k = d.kpis.period;
    assert.equal(k.days, 2);
    assert.equal(k.orders, 60);
    // OPD: 20 values 10..48 within 60, 6 x 70 over -> 40 of 52
    assert.equal(k.opdN, 52);
    assert.equal(k.opdWithinPct, Math.round((40 / 52) * 1000) / 10);
    assert.equal(k.medianMin.OPD, 35); // 10,10,12,12,...,48,48 then 70 (x12): the 26th and 27th of 52 are 34 and 36
    assert.equal(k.medianMin.ER, 12);
    assert.equal(k.medianMin.IPD, 25);
    assert.equal(k.aborted, 4);
    assert.equal(k.abortPct, Math.round((4 / 64) * 1000) / 10);
    assert.equal(k.critical, 6);
    assert.equal(k.abnormalPct, Math.round((36 / 110) * 1000) / 10);
    assert.deepEqual(d.kpis.fy.orders, 60);

    const jan = d.months.find((m) => m.key === "2026-01");
    assert.deepEqual(jan.orders, { OPD: 52, IPD: 2, ER: 6 });
    assert.equal(jan.opdWithin, 40);
    assert.equal(d.months[0].key, "2026-01", "the fiscal year part with data");

    const cbc = d.tat.find((r) => r.group === "CBC" && r.dept === "IPD");
    assert.equal(cbc.n, 2);
    assert.equal(cbc.suppressed, true, "1..4 measured orders are not shown");
    assert.equal(cbc.median, null);
    const erAll = d.tat.find((r) => r.group === "ALL" && r.dept === "ER");
    assert.equal(erAll.suppressed, false);
    assert.equal(erAll.withinPct, 100);

    assert.equal(d.heatmap.days.reduce((a, b) => a + b, 0), 2);
    assert.equal(d.forms[0].name, "03 - CHEMISTRY");
    assert.deepEqual(
      d.abortsPeriod.map((a) => [a.name, a.orders]),
      [["สั่งซ้ำ", 2], ["สั่งผิด", 2]],
    );
    const creat = d.itemsPeriod.find((r) => r.code === 78);
    assert.equal(creat.critical, 6);
    const fbs = d.itemsPeriod.find((r) => r.code === 76);
    assert.equal(fbs.critical, 0);
    assert.equal(d.income.total, 2 * 4750.25);
    assert.deepEqual(
      d.income.groups.map((g) => g.code),
      ["UC", "OFC"],
    );
  });

  it("suppresses small per-test counts", async () => {
    const res = await loadLabDashboard(queryable(db), { from: "2026-01-05", to: "2026-01-05", tab: "critical" });
    const creat = res.data.itemsPeriod.find((r) => r.code === 78);
    assert.equal(creat.critical, null, "3 critical values in one day -> <5");
    assert.equal(creat.abnormal, 11);
    assert.equal(res.data.period.mode, "range");
  });

  it("falls back to the newest month on bad parameters", async () => {
    const res = await loadLabDashboard(queryable(db), { from: "2026-02-30", to: "2026-01-01" });
    assert.equal(res.status, "ok");
    assert.ok(res.notice);
    assert.equal(res.data.period.mode, "month");
  });
});

// db/025 end to end on PGlite: the worker's write (scripts/lib/opd-write.mjs)
// and the web app's read (src/lib/opd/std-read.ts + province-stats.ts) of the
// spclty figures. Synthetic visits only (no hospital figures, no identifiers).
// Run with: npm test (node --experimental-strip-types --import ./test/register.mjs).
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { aggregateStd, aggregateStdSpclty, aggregateStdToday, stdVisit, stdVisitToday } from "../scripts/lib/hosxp-opd-std.mjs";
import { hasSpcltyTables, missingStdDays, writeStdDay, writeStdToday } from "../scripts/lib/opd-write.mjs";
import { buildProvinceRows, SPCLTY_NAMING, SPCLTY_SCHEME } from "../src/lib/opd/province-stats.ts";
import { loadSpcltyDays, loadSpcltyNames, loadSpcltyRows } from "../src/lib/opd/std-read.ts";
import { stdRow } from "./fixtures.mjs";
import { migratedDb, pgClient, queryable } from "./pg.mjs";

const DAY = "2026-01-05";
const departments = new Map([["001", "001-ห้องตรวจทดสอบ"]]);
const spclties = new Map([
  ["01", "อายุรกรรม"],
  ["12", "ฉุกเฉิน"],
]);

/** n copies of a synthetic STD_SQL row. */
const many = (n, over) => Array.from({ length: n }, () => stdRow(over));

/**
 * Spclty 01, all before noon, walk-in: 6 plain visits, 6 with a lab order,
 * 5 with only a special investigation, 5 delivered by post, 5 admitted.
 * Spclty 12: 6 walk-in visits after noon.
 */
const rows = [
  ...many(6, {}),
  ...many(6, { lab_xray: 1 }),
  ...many(5, { items: "1|1" }),
  ...many(5, { delivery: 1 }),
  ...many(5, { admitted: 1 }),
  ...many(6, { spclty: "12", am: 0 }),
];
const visits = rows.map(stdVisit);

const write = async (db, day, withSpclty) => {
  const client = pgClient(db);
  const agg = aggregateStd(visits, departments);
  const spclty = withSpclty ? { agg: aggregateStdSpclty(visits, spclties), names: spclties } : null;
  await client.query("BEGIN");
  await writeStdDay(client, day, agg, departments, visits.length, "backfill", spclty);
  await client.query("COMMIT");
};

describe("db/025 spclty figures", () => {
  let db;
  before(async () => {
    db = await migratedDb();
  });

  it("is detected and fills missing days computed before it", async () => {
    assert.equal(await hasSpcltyTables(pgClient(db)), true);
    await write(db, "2026-01-04", false);
    assert.deepEqual(await missingStdDays(pgClient(db), "2026-01-04", "2026-01-04"), []);
    assert.deepEqual(await missingStdDays(pgClient(db), "2026-01-04", "2026-01-04", true), ["2026-01-04"]);
    await write(db, "2026-01-04", true);
    assert.deepEqual(await missingStdDays(pgClient(db), "2026-01-04", "2026-01-04", true), []);
  });

  it("writes the day, the groups and the names", async () => {
    await write(db, DAY, true);
    await write(db, DAY, true); // replaced, not doubled
    const [day] = (await db.query("SELECT included, admitted FROM opd_std_spclty_day WHERE visit_date = $1", [DAY])).rows;
    assert.deepEqual(day, { included: 33, admitted: 5 });
    const [sum] = (await db.query("SELECT sum(visits)::int AS v FROM opd_std_spclty_group WHERE visit_date = $1", [DAY])).rows;
    assert.equal(sum.v, 33);
    assert.deepEqual([...(await loadSpcltyNames(queryable(db)))], [...spclties]);
    assert.equal(await loadSpcltyDays(queryable(db), DAY, DAY), 1);
  });

  it("deleting the opd_std_day row removes the spclty rows (cascade)", async () => {
    await db.query("DELETE FROM opd_std_day WHERE visit_date = '2026-01-04'");
    const left = (await db.query("SELECT count(*)::int AS n FROM opd_std_spclty_group WHERE visit_date = '2026-01-04'")).rows[0];
    assert.equal(left.n, 0);
  });

  it("manual: admitted out, special counts as an extra test, delivered drug = 0 min", async () => {
    const data = await loadSpcltyRows(queryable(db), DAY, DAY, "manual");
    const view = buildProvinceRows(data, await loadSpcltyNames(queryable(db)), SPCLTY_SCHEME, SPCLTY_NAMING).all;
    assert.equal(view.total.name, "รวมทุกสาขา");
    assert.deepEqual(
      view.rows.map((r) => [r.key, r.name]),
      [
        ["01", "อายุรกรรม"],
        ["12", "ฉุกเฉิน"],
      ],
    );
    const med = view.rows[0].cells;
    assert.equal(med.total.visits, 22, "6 + 6 + 5 + 5, admitted left out");
    assert.equal(med.W1.visits, 11, "plain + delivered");
    assert.equal(med.W3.visits, 11, "lab + special");
    assert.equal(med.A1.visits, 0);
    // W1: 6 x 30 min + 5 x 0 min (delivered) over 11
    assert.equal(med.W1.measures.drug.avg, Math.round(((6 * 30) / 11) * 100) / 100);
    assert.equal(view.rows[1].cells.W2.visits, 6, "ER after noon, walk-in");
  });

  it("txt: every visit, extra test = LAB / X-RAY only, drug as dispensed", async () => {
    const data = await loadSpcltyRows(queryable(db), DAY, DAY, "txt");
    const med = buildProvinceRows(data, new Map(), SPCLTY_SCHEME, SPCLTY_NAMING).all.rows[0].cells;
    assert.equal(med.total.visits, 27);
    assert.equal(med.W3.visits, 6);
    assert.equal(med.W1.visits, 21);
    assert.equal(med.W1.measures.drug.avg, 30);
  });

  it("keeps the small-cell suppression (1-4) and its partner rule", async () => {
    const small = [
      ...many(3, { appt: 1 }).map(stdVisit),
      ...many(8, {}).map(stdVisit),
      ...many(6, { lab_xray: 1 }).map(stdVisit),
    ];
    const g = aggregateStdSpclty(small, spclties).groups;
    // the groups as the reader sums them (manual: no admitted / delivery here)
    const data = g.map((x) => ({
      dep_code: x.spclty,
      period: x.period,
      appt: x.appt,
      lab_xray: x.labXray || x.special,
      visits: x.visits,
      screen_n: x.screen.n,
      screen_sec: x.screen.sec,
      doctor_n: x.doctor.n,
      doctor_sec: x.doctor.sec,
      drug_n: x.drugM.n,
      drug_sec: x.drugM.sec,
      total_n: x.totalM.n,
      total_sec: x.totalM.sec,
      neg: 0,
    }));
    const cells = buildProvinceRows(data, spclties, SPCLTY_SCHEME, SPCLTY_NAMING).all.rows[0].cells;
    assert.equal(cells.A1.suppressed, true);
    assert.equal(cells.A1.visits, null);
    assert.equal(cells.W3.suppressed, true, "partner: the smallest other non-empty group");
    assert.equal(cells.W1.visits, 8);
    assert.equal(cells.total.visits, 17);
  });

  it("writes today's spclty figures (drug only of closed visits) and replaces the day", async () => {
    const client = pgClient(db);
    const today = [...visits, stdVisit(stdRow({ closed: 0 }))];
    for (const day of ["2026-01-06", "2026-01-07"]) {
      const agg = aggregateStdToday(today, departments);
      const sp = { agg: aggregateStdSpclty(today.map(stdVisitToday), spclties), names: spclties };
      await client.query("BEGIN");
      await writeStdToday(client, day, agg, departments, agg.closed, sp);
      await client.query("COMMIT");
    }
    const days = (await db.query("SELECT visit_date::text AS d, included, admitted, closed FROM opd_std_today_spclty_day")).rows;
    assert.deepEqual(days, [{ d: "2026-01-07", included: 34, admitted: 5, closed: 33 }]);
    const [s] = (
      await db.query("SELECT sum(visits)::int AS v, sum(drug_m_n)::int AS dm, sum(screen_n)::int AS sn FROM opd_std_today_spclty_group")
    ).rows;
    assert.deepEqual(s, { v: 34, dm: 33, sn: 34 });
  });
});

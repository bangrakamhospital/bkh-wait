// db/027 end to end on PGlite: the entry store (src/lib/lab/quality-store.ts,
// audited writes) and the /lab quality read (src/lib/lab/quality-read.ts).
// Synthetic numbers only (no hospital figures, no names).
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { aggregateLabDay } from "../scripts/lib/hosxp-lab.mjs";
import { withLabLock, writeLabDay } from "../scripts/lib/lab-write.mjs";
import { parseIqcInput } from "../src/lib/lab/quality.ts";
import { loadLabQuality } from "../src/lib/lab/quality-read.ts";
import {
  createEqa,
  createProgram,
  createTest,
  deleteEqa,
  deleteIqc,
  grantEditor,
  hasQualityTables,
  isLabEditor,
  listEqaRounds,
  listIqcMonth,
  listTests,
  revokeEditor,
  updateEqa,
  updateTest,
  upsertIqc,
} from "../src/lib/lab/quality-store.ts";
import { loadLabDashboard } from "../src/lib/lab/read.ts";
import { migratedDb, pgClient, queryable } from "./pg.mjs";

const actor = { id: "local:tester", name: "ผู้ทดสอบ", actor: "local:tester" };
const iqc = (over) => {
  const r = parseIqcInput({ level: 1, month: "2026-11", targetMean: 100, obsMean: 100, obsSd: 2, nRuns: 30, nRejected: 0, ...over });
  assert.equal(r.ok, true, r.error);
  return r.value;
};
const auditRows = async (db, entity) =>
  (await db.query("SELECT action, entity_id, detail FROM audit_log WHERE entity = $1 ORDER BY id", [entity])).rows;
const period = (over) => ({ mode: "month", from: "2026-11-01", to: "2026-11-30", fyBE: 2570, fyFrom: "2026-10-01", fyTo: "2026-11-30", ...over });

describe("db/027 lab quality", () => {
  let db;
  let q;
  let glu;
  let crea;

  before(async () => {
    db = await migratedDb();
    q = queryable(db);
  });

  it("is applied with generic seeds", async () => {
    assert.equal(await hasQualityTables(q), true);
    const tests = await listTests(q);
    assert.equal(tests.length, 10);
    glu = tests.find((t) => t.code === "GLU");
    crea = tests.find((t) => t.code === "CREA");
    assert.equal(glu.teaPct, 8);
    const empty = await loadLabQuality(q, period());
    assert.equal(empty.available, true);
    assert.equal(empty.hasData, false);
    assert.equal(empty.months.length, 12);
  });

  it("upserts IQC rows with an audit trail", async () => {
    const a = await upsertIqc(q, iqc({ testId: glu.id, level: 1, obsMean: 102, obsSd: 2, nRuns: 40, nRejected: 1 }), actor);
    assert.equal(a.ok, true);
    assert.equal(a.value.month, "2026-11");
    const b = await upsertIqc(q, iqc({ testId: glu.id, level: 1, obsMean: 101, obsSd: 2, nRuns: 40, nRejected: 2 }), actor);
    assert.equal(b.ok, true);
    assert.equal(b.value.nRejected, 2, "replaced, not doubled");
    await upsertIqc(q, iqc({ testId: glu.id, level: 2, targetMean: 300, obsMean: 297, obsSd: 3, nRuns: 40, nRejected: 0 }), actor);
    await upsertIqc(q, iqc({ testId: crea.id, level: 1, targetMean: 1, obsMean: 1, obsSd: 0.05, nRuns: 20, nRejected: 0, biasPct: 3 }), actor);
    assert.equal((await listIqcMonth(q, "2026-11")).length, 3);

    const log = await auditRows(db, "lab_iqc_month");
    assert.deepEqual(log.map((r) => r.action).slice(0, 2), ["lab_quality.lab_iqc_month.insert", "lab_quality.lab_iqc_month.update"]);
    assert.equal(log[1].detail.old.nRejected, 1);
    assert.equal(log[1].detail.new.nRejected, 2);
    assert.equal(log[0].detail.old, null);

    assert.deepEqual(await upsertIqc(q, iqc({ testId: 9999 }), actor), { ok: false, error: "unknown_test" });
    await assert.rejects(db.query("INSERT INTO lab_iqc_month (test_id, level, month, target_mean, obs_mean, obs_sd, n_runs, n_rejected, entered_by) VALUES ($1, 1, '2026-11-02', 1, 1, 1, 1, 0, 'x')", [glu.id]), /lab_iqc_month_first/);
    await assert.rejects(db.query("INSERT INTO lab_iqc_month (test_id, level, month, target_mean, obs_mean, obs_sd, n_runs, n_rejected, entered_by) VALUES ($1, 3, '2026-11-01', 1, 1, 1, 1, 2, 'x')", [glu.id]), /lab_iqc_rejected/);
  });

  it("creates, edits and deletes EQA rounds", async () => {
    const [{ id: chem }] = (await db.query("SELECT id FROM lab_eqa_program WHERE name = 'เคมีคลินิก'")).rows;
    const r1 = await createEqa(q, { programId: chem, provider: "ผู้จัดตัวอย่าง", roundLabel: "R1", roundDate: "2026-11-10", nAnalytes: 20, nAcceptable: 19, score: "", remark: "" }, actor);
    assert.equal(r1.ok, true);
    assert.equal(r1.value.status, "pass");
    assert.equal(r1.value.acceptablePct, 95);
    const dup = await createEqa(q, { programId: chem, provider: "", roundLabel: "R1", roundDate: "2026-11-10", nAnalytes: 5, nAcceptable: 5, score: "", remark: "" }, actor);
    assert.deepEqual(dup, { ok: false, error: "conflict" });
    const r2 = await createEqa(q, { programId: chem, provider: "", roundLabel: "R2", roundDate: "2026-11-20", nAnalytes: 10, nAcceptable: 9, score: "", remark: "" }, actor);
    const up = await updateEqa(q, r2.value.id, { programId: chem, provider: "", roundLabel: "R2", roundDate: "2026-11-20", nAnalytes: 10, nAcceptable: 7, score: "", remark: "แก้ไข" }, actor);
    assert.equal(up.value.status, "fail");
    const r3 = await createEqa(q, { programId: chem, provider: "", roundLabel: "R3", roundDate: "2026-11-25", nAnalytes: 4, nAcceptable: 4, score: "", remark: "" }, actor);
    assert.deepEqual(await deleteEqa(q, r3.value.id, actor), { ok: true, value: null });
    assert.deepEqual(await deleteEqa(q, r3.value.id, actor), { ok: false, error: "not_found" });
    assert.deepEqual(await createEqa(q, { programId: 9999, provider: "", roundLabel: "X", roundDate: "2026-11-01", nAnalytes: 1, nAcceptable: 1, score: "", remark: "" }, actor), { ok: false, error: "unknown_program" });
    assert.equal((await listEqaRounds(q, "2026-10-01", "2027-09-30")).length, 2);
    const log = await auditRows(db, "lab_eqa_round");
    assert.deepEqual(log.map((r) => r.action.split(".").pop()), ["insert", "insert", "update", "insert", "delete"]);
    assert.equal(log[2].detail.old.nAcceptable, 9);
    assert.equal(log[4].detail.new, null);
  });

  it("edits masters and refuses duplicates", async () => {
    const t = await createTest(q, { code: "TST", name: "Test X", unit: "", section: "", teaPct: 12, active: true, sort: 200 }, actor);
    assert.equal(t.ok, true);
    assert.deepEqual(await createTest(q, { code: "TST", name: "Dup", unit: "", section: "", teaPct: 12, active: true, sort: 0 }, actor), { ok: false, error: "conflict" });
    const u = await updateTest(q, t.value.id, { ...t.value, teaPct: 15, active: false }, actor);
    assert.equal(u.value.teaPct, 15);
    assert.equal((await listTests(q, true)).some((x) => x.code === "TST"), false, "inactive hidden");
    const p = await createProgram(q, { name: "โปรแกรมทดสอบ", provider: "", targetPct: 90, warnPct: 70, active: true, sort: 99 }, actor);
    assert.equal(p.ok, true);
    assert.equal((await auditRows(db, "lab_qc_test")).length, 2);
    // masters are never deleted: referenced rows block it in the database too
    await assert.rejects(db.query("DELETE FROM lab_qc_test WHERE id = $1", [glu.id]), /foreign key/);
  });

  it("grants and revokes lab editors", async () => {
    assert.equal(await isLabEditor(q, "sso:abc"), false);
    assert.equal((await grantEditor(q, "sso:abc", "เจ้าหน้าที่ทดสอบ", actor)).ok, true);
    assert.deepEqual(await grantEditor(q, "sso:abc", "", actor), { ok: false, error: "conflict" });
    assert.equal(await isLabEditor(q, "sso:abc"), true);
    assert.deepEqual(await revokeEditor(q, "sso:abc", actor), { ok: true, value: null });
    assert.equal(await isLabEditor(q, "sso:abc"), false);
    assert.deepEqual((await auditRows(db, "lab_editor")).map((r) => r.action), ["lab_quality.lab_editor.insert", "lab_quality.lab_editor.delete"]);
  });

  it("reads the quality tab of a month", async () => {
    const d = await loadLabQuality(q, period());
    assert.equal(d.hasData, true);
    assert.deepEqual([d.from, d.to], ["2026-11-01", "2026-11-30"]);
    // runs 40 + 40 + 20 = 100, rejected 2
    assert.deepEqual([d.runs, d.rejected, d.iqcPct], [100, 2, 98]);
    // EQA: 19/20 + 7/10
    assert.deepEqual([d.analytes, d.acceptable, d.eqaPct], [30, 26, 86.7]);
    assert.deepEqual([d.roundsTotal, d.roundsFailed], [2, 1]);

    const g = d.sigma.find((r) => r.code === "GLU");
    // L1: cv 2/101*100, bias 1; L2: cv 3/297*100, bias -1 -> |bias| 1
    const cv = (200 / 101 + 300 / 297) / 2;
    assert.equal(g.cv, Math.round(cv * 100) / 100);
    assert.equal(g.bias, 1);
    assert.equal(g.sigma, Math.round(((8 - 1) / cv) * 100) / 100);
    assert.equal(g.rating, "good");
    const c = d.sigma.find((r) => r.code === "CREA");
    assert.deepEqual([c.cv, c.bias, c.sigma, c.rating], [5, 3, 1.4, "poor"]);
    assert.deepEqual([d.sigmaGood, d.sigmaTotal], [1, 2]);

    const chem = d.programs.find((p) => p.name === "เคมีคลินิก");
    assert.deepEqual([chem.rounds, chem.roundsFy, chem.acceptablePct, chem.status, chem.failedRounds, chem.lastLabel], [2, 2, 86.7, "warn", 1, "R2"]);

    const nov = d.months.find((m) => m.key === "2026-11");
    assert.deepEqual([nov.iqcPct, nov.eqaPct], [98, 86.7]);
    assert.equal(d.months.find((m) => m.key === "2026-12").iqcPct, null);

    const other = await loadLabQuality(q, period({ from: "2026-12-01", to: "2026-12-31" }));
    assert.equal(other.hasData, false);
    assert.equal(other.months.find((m) => m.key === "2026-11").iqcPct, 98, "the chart keeps the fiscal year");
  });

  it("is part of /lab ?tab=quality and not of the other tabs", async () => {
    await withLabLock(pgClient(db), (c) =>
      writeLabDay(c, "2026-11-05", aggregateLabDay({ heads: [], items: [], abort: [], reason: [], income: [] }), new Map(), "backfill"),
    );
    const res = await loadLabDashboard(q, { month: "2026-11", tab: "quality" });
    assert.equal(res.status, "ok");
    assert.equal(res.data.quality.hasData, true);
    assert.equal(res.data.quality.to, "2026-11-30", "whole month, not cut to the HOSxP days");
    const ov = await loadLabDashboard(q, { month: "2026-11" });
    assert.equal(ov.data.quality, null);
  });

  it("deletes an IQC row with an audit trail", async () => {
    assert.deepEqual(await deleteIqc(q, crea.id, 1, "2026-11", actor), { ok: true, value: null });
    assert.deepEqual(await deleteIqc(q, crea.id, 1, "2026-11", actor), { ok: false, error: "not_found" });
    const log = await auditRows(db, "lab_iqc_month");
    assert.equal(log.at(-1).action, "lab_quality.lab_iqc_month.delete");
    assert.equal(log.at(-1).detail.old.biasPct, 3);
  });
});

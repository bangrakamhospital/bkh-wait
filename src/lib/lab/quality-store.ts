import "server-only";

import type { Queryable } from "@/lib/db/pg";

import {
  eqaStatus,
  pctOf,
  type EqaInput,
  type EqaProgram,
  type EqaProgramInput,
  type EqaRound,
  type IqcInput,
  type IqcRow,
  type LabEditor,
  type QcLevel,
  type QcTest,
  type QcTestInput,
  type QualityActor,
} from "./quality";

/**
 * Data access of the lab quality entry (db/027). Every function takes a
 * Queryable: the API routes pass a transaction of withPgTransaction, the
 * tests pass PGlite (test/lab-quality-db.test.mjs). $n parameters only.
 *
 * Writes lock the row (SELECT .. FOR UPDATE), change it and append ONE
 * audit_log row { old, new } in the same transaction: a failed audit insert
 * rolls the change back. Results: { ok: true, .. } or { ok: false, error }
 * with error "not_found" | "conflict" | "unknown_test" | "unknown_program".
 */

export type WriteResult<T> = { ok: true; value: T } | { ok: false; error: "not_found" | "conflict" | "unknown_test" | "unknown_program" };

async function audit(tx: Queryable, actor: QualityActor, table: string, op: "insert" | "update" | "delete", id: string, oldRow: unknown, newRow: unknown) {
  await tx.query(`INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5::jsonb)`, [
    actor.actor || actor.id,
    `lab_quality.${table}.${op}`,
    table,
    id,
    JSON.stringify({ old: oldRow ?? null, new: newRow ?? null }),
  ]);
}

const n = (v: unknown): number => Number(v);
const nn = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

/** Is db/027 applied? (the page shows a notice before the migration). */
export async function hasQualityTables(db: Queryable): Promise<boolean> {
  const [r] = await db.query<{ ok: boolean }>("SELECT to_regclass('wait.lab_iqc_month') IS NOT NULL AS ok");
  return !!r?.ok;
}

// ---------------------------------------------------------------------------
// editors (permission)
// ---------------------------------------------------------------------------

export async function isLabEditor(db: Queryable, principal: string): Promise<boolean> {
  if (!principal) return false;
  const rows = await db.query("SELECT 1 FROM lab_editor WHERE principal = $1", [principal]);
  return rows.length > 0;
}

export async function listEditors(db: Queryable): Promise<LabEditor[]> {
  const rows = await db.query<{ principal: string; name: string; granted_by_name: string; granted_at: unknown }>(
    "SELECT principal, name, granted_by_name, granted_at FROM lab_editor ORDER BY granted_at, principal",
  );
  return rows.map((r) => ({ principal: r.principal, name: r.name, grantedByName: r.granted_by_name, grantedAt: iso(r.granted_at) }));
}

/** Approved Provider ID users that can be granted (staff; admins edit anyway). */
export async function listGrantableUsers(db: Queryable): Promise<{ principal: string; name: string; jobPosition: string }[]> {
  const rows = await db.query<{ sub: string; name: string; job_position: string }>(
    `SELECT sub, name, job_position FROM app_user WHERE status = 'approved' AND role = 'staff' ORDER BY name, id LIMIT 2000`,
  );
  return rows.map((r) => ({ principal: `sso:${r.sub}`, name: r.name, jobPosition: r.job_position }));
}

export async function grantEditor(tx: Queryable, principal: string, name: string, actor: QualityActor): Promise<WriteResult<LabEditor>> {
  const before = await tx.query("SELECT principal FROM lab_editor WHERE principal = $1 FOR UPDATE", [principal]);
  if (before.length) return { ok: false, error: "conflict" };
  const [r] = await tx.query<{ principal: string; name: string; granted_by_name: string; granted_at: unknown }>(
    `INSERT INTO lab_editor (principal, name, granted_by, granted_by_name) VALUES ($1, $2, $3, $4)
     RETURNING principal, name, granted_by_name, granted_at`,
    [principal, name, actor.id, actor.name],
  );
  const value = { principal: r.principal, name: r.name, grantedByName: r.granted_by_name, grantedAt: iso(r.granted_at) };
  await audit(tx, actor, "lab_editor", "insert", principal, null, { principal, name });
  return { ok: true, value };
}

export async function revokeEditor(tx: Queryable, principal: string, actor: QualityActor): Promise<WriteResult<null>> {
  const [old] = await tx.query<{ principal: string; name: string }>("DELETE FROM lab_editor WHERE principal = $1 RETURNING principal, name", [principal]);
  if (!old) return { ok: false, error: "not_found" };
  await audit(tx, actor, "lab_editor", "delete", principal, old, null);
  return { ok: true, value: null };
}

// ---------------------------------------------------------------------------
// test master
// ---------------------------------------------------------------------------

interface TestRow {
  id: number;
  code: string;
  name: string;
  unit: string;
  section: string;
  tea_pct: unknown;
  active: boolean;
  sort: number;
  updated_at: unknown;
}

const TEST_COLS = "id, code, name, unit, section, tea_pct, active, sort, updated_at";

const toTest = (r: TestRow): QcTest => ({
  id: n(r.id),
  code: r.code,
  name: r.name,
  unit: r.unit,
  section: r.section,
  teaPct: n(r.tea_pct),
  active: r.active,
  sort: n(r.sort),
  updatedAt: iso(r.updated_at),
});

const testSnapshot = (t: QcTest) => ({ code: t.code, name: t.name, unit: t.unit, section: t.section, teaPct: t.teaPct, active: t.active, sort: t.sort });

export async function listTests(db: Queryable, activeOnly = false): Promise<QcTest[]> {
  const rows = await db.query<TestRow>(`SELECT ${TEST_COLS} FROM lab_qc_test ${activeOnly ? "WHERE active" : ""} ORDER BY sort, code`);
  return rows.map(toTest);
}

export async function createTest(tx: Queryable, input: QcTestInput, actor: QualityActor): Promise<WriteResult<QcTest>> {
  const dup = await tx.query("SELECT 1 FROM lab_qc_test WHERE code = $1", [input.code]);
  if (dup.length) return { ok: false, error: "conflict" };
  const [r] = await tx.query<TestRow>(
    `INSERT INTO lab_qc_test (code, name, unit, section, tea_pct, active, sort, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${TEST_COLS}`,
    [input.code, input.name, input.unit, input.section, input.teaPct, input.active, input.sort, actor.id],
  );
  const t = toTest(r);
  await audit(tx, actor, "lab_qc_test", "insert", String(t.id), null, testSnapshot(t));
  return { ok: true, value: t };
}

export async function updateTest(tx: Queryable, id: number, input: QcTestInput, actor: QualityActor): Promise<WriteResult<QcTest>> {
  const [cur] = await tx.query<TestRow>(`SELECT ${TEST_COLS} FROM lab_qc_test WHERE id = $1 FOR UPDATE`, [id]);
  if (!cur) return { ok: false, error: "not_found" };
  const dup = await tx.query("SELECT 1 FROM lab_qc_test WHERE code = $1 AND id <> $2", [input.code, id]);
  if (dup.length) return { ok: false, error: "conflict" };
  const [r] = await tx.query<TestRow>(
    `UPDATE lab_qc_test SET code = $2, name = $3, unit = $4, section = $5, tea_pct = $6, active = $7, sort = $8,
            updated_by = $9, updated_at = now()
      WHERE id = $1 RETURNING ${TEST_COLS}`,
    [id, input.code, input.name, input.unit, input.section, input.teaPct, input.active, input.sort, actor.id],
  );
  const t = toTest(r);
  await audit(tx, actor, "lab_qc_test", "update", String(id), testSnapshot(toTest(cur)), testSnapshot(t));
  return { ok: true, value: t };
}

// ---------------------------------------------------------------------------
// EQA programme master
// ---------------------------------------------------------------------------

interface ProgramRow {
  id: number;
  name: string;
  provider: string;
  target_pct: unknown;
  warn_pct: unknown;
  active: boolean;
  sort: number;
  updated_at: unknown;
}

const PROGRAM_COLS = "id, name, provider, target_pct, warn_pct, active, sort, updated_at";

const toProgram = (r: ProgramRow): EqaProgram => ({
  id: n(r.id),
  name: r.name,
  provider: r.provider,
  targetPct: n(r.target_pct),
  warnPct: n(r.warn_pct),
  active: r.active,
  sort: n(r.sort),
  updatedAt: iso(r.updated_at),
});

const programSnapshot = (p: EqaProgram) => ({ name: p.name, provider: p.provider, targetPct: p.targetPct, warnPct: p.warnPct, active: p.active, sort: p.sort });

export async function listPrograms(db: Queryable, activeOnly = false): Promise<EqaProgram[]> {
  const rows = await db.query<ProgramRow>(`SELECT ${PROGRAM_COLS} FROM lab_eqa_program ${activeOnly ? "WHERE active" : ""} ORDER BY sort, name`);
  return rows.map(toProgram);
}

export async function createProgram(tx: Queryable, input: EqaProgramInput, actor: QualityActor): Promise<WriteResult<EqaProgram>> {
  const dup = await tx.query("SELECT 1 FROM lab_eqa_program WHERE name = $1", [input.name]);
  if (dup.length) return { ok: false, error: "conflict" };
  const [r] = await tx.query<ProgramRow>(
    `INSERT INTO lab_eqa_program (name, provider, target_pct, warn_pct, active, sort, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${PROGRAM_COLS}`,
    [input.name, input.provider, input.targetPct, input.warnPct, input.active, input.sort, actor.id],
  );
  const p = toProgram(r);
  await audit(tx, actor, "lab_eqa_program", "insert", String(p.id), null, programSnapshot(p));
  return { ok: true, value: p };
}

export async function updateProgram(tx: Queryable, id: number, input: EqaProgramInput, actor: QualityActor): Promise<WriteResult<EqaProgram>> {
  const [cur] = await tx.query<ProgramRow>(`SELECT ${PROGRAM_COLS} FROM lab_eqa_program WHERE id = $1 FOR UPDATE`, [id]);
  if (!cur) return { ok: false, error: "not_found" };
  const dup = await tx.query("SELECT 1 FROM lab_eqa_program WHERE name = $1 AND id <> $2", [input.name, id]);
  if (dup.length) return { ok: false, error: "conflict" };
  const [r] = await tx.query<ProgramRow>(
    `UPDATE lab_eqa_program SET name = $2, provider = $3, target_pct = $4, warn_pct = $5, active = $6, sort = $7,
            updated_by = $8, updated_at = now()
      WHERE id = $1 RETURNING ${PROGRAM_COLS}`,
    [id, input.name, input.provider, input.targetPct, input.warnPct, input.active, input.sort, actor.id],
  );
  const p = toProgram(r);
  await audit(tx, actor, "lab_eqa_program", "update", String(id), programSnapshot(toProgram(cur)), programSnapshot(p));
  return { ok: true, value: p };
}

// ---------------------------------------------------------------------------
// IQC monthly rows
// ---------------------------------------------------------------------------

interface IqcDbRow {
  test_id: number;
  level: number;
  month: string;
  target_mean: unknown;
  target_sd: unknown;
  obs_mean: unknown;
  obs_sd: unknown;
  n_runs: number;
  n_rejected: number;
  v_1_3s: number | null;
  v_2_2s: number | null;
  v_r_4s: number | null;
  v_4_1s: number | null;
  v_10x: number | null;
  bias_pct: unknown;
  note: string;
  entered_by: string;
  entered_by_name: string;
  updated_at: unknown;
}

const IQC_COLS = `test_id, level, to_char(month, 'YYYY-MM') AS month, target_mean, target_sd, obs_mean, obs_sd, n_runs, n_rejected,
  v_1_3s, v_2_2s, v_r_4s, v_4_1s, v_10x, bias_pct, note, entered_by, entered_by_name, updated_at`;

const toIqc = (r: IqcDbRow): IqcRow => ({
  testId: n(r.test_id),
  level: n(r.level) as QcLevel,
  month: r.month,
  targetMean: n(r.target_mean),
  targetSd: nn(r.target_sd),
  obsMean: n(r.obs_mean),
  obsSd: n(r.obs_sd),
  nRuns: n(r.n_runs),
  nRejected: n(r.n_rejected),
  v13s: nn(r.v_1_3s),
  v22s: nn(r.v_2_2s),
  vR4s: nn(r.v_r_4s),
  v41s: nn(r.v_4_1s),
  v10x: nn(r.v_10x),
  biasPct: nn(r.bias_pct),
  note: r.note,
  enteredBy: r.entered_by,
  enteredByName: r.entered_by_name,
  updatedAt: iso(r.updated_at),
});

const iqcSnapshot = (r: IqcInput) => ({
  testId: r.testId, level: r.level, month: r.month, targetMean: r.targetMean, targetSd: r.targetSd, obsMean: r.obsMean, obsSd: r.obsSd,
  nRuns: r.nRuns, nRejected: r.nRejected, v13s: r.v13s, v22s: r.v22s, vR4s: r.vR4s, v41s: r.v41s, v10x: r.v10x, biasPct: r.biasPct, note: r.note,
});

const iqcKey = (testId: number, level: number, month: string) => `${testId}:${level}:${month}`;

/** IQC rows of one month ("YYYY-MM"). */
export async function listIqcMonth(db: Queryable, month: string): Promise<IqcRow[]> {
  const rows = await db.query<IqcDbRow>(`SELECT ${IQC_COLS} FROM lab_iqc_month WHERE month = ($1 || '-01')::date ORDER BY test_id, level`, [month]);
  return rows.map(toIqc);
}

/** Insert or replace the row of (test, level, month). */
export async function upsertIqc(tx: Queryable, input: IqcInput, actor: QualityActor): Promise<WriteResult<IqcRow>> {
  const test = await tx.query("SELECT 1 FROM lab_qc_test WHERE id = $1", [input.testId]);
  if (!test.length) return { ok: false, error: "unknown_test" };
  const [cur] = await tx.query<IqcDbRow>(
    `SELECT ${IQC_COLS} FROM lab_iqc_month WHERE test_id = $1 AND level = $2 AND month = ($3 || '-01')::date FOR UPDATE`,
    [input.testId, input.level, input.month],
  );
  const p = [
    input.testId, input.level, input.month, input.targetMean, input.targetSd, input.obsMean, input.obsSd, input.nRuns, input.nRejected,
    input.v13s, input.v22s, input.vR4s, input.v41s, input.v10x, input.biasPct, input.note, actor.id, actor.name,
  ];
  const [r] = await tx.query<IqcDbRow>(
    `INSERT INTO lab_iqc_month (test_id, level, month, target_mean, target_sd, obs_mean, obs_sd, n_runs, n_rejected,
                                v_1_3s, v_2_2s, v_r_4s, v_4_1s, v_10x, bias_pct, note, entered_by, entered_by_name)
     VALUES ($1, $2, ($3 || '-01')::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     ON CONFLICT (test_id, level, month) DO UPDATE SET
       target_mean = EXCLUDED.target_mean, target_sd = EXCLUDED.target_sd, obs_mean = EXCLUDED.obs_mean, obs_sd = EXCLUDED.obs_sd,
       n_runs = EXCLUDED.n_runs, n_rejected = EXCLUDED.n_rejected, v_1_3s = EXCLUDED.v_1_3s, v_2_2s = EXCLUDED.v_2_2s,
       v_r_4s = EXCLUDED.v_r_4s, v_4_1s = EXCLUDED.v_4_1s, v_10x = EXCLUDED.v_10x, bias_pct = EXCLUDED.bias_pct, note = EXCLUDED.note,
       entered_by = EXCLUDED.entered_by, entered_by_name = EXCLUDED.entered_by_name, updated_at = now()
     RETURNING ${IQC_COLS}`,
    p,
  );
  const row = toIqc(r);
  await audit(tx, actor, "lab_iqc_month", cur ? "update" : "insert", iqcKey(row.testId, row.level, row.month), cur ? iqcSnapshot(toIqc(cur)) : null, iqcSnapshot(row));
  return { ok: true, value: row };
}

export async function deleteIqc(tx: Queryable, testId: number, level: number, month: string, actor: QualityActor): Promise<WriteResult<null>> {
  const [old] = await tx.query<IqcDbRow>(
    `DELETE FROM lab_iqc_month WHERE test_id = $1 AND level = $2 AND month = ($3 || '-01')::date RETURNING ${IQC_COLS}`,
    [testId, level, month],
  );
  if (!old) return { ok: false, error: "not_found" };
  await audit(tx, actor, "lab_iqc_month", "delete", iqcKey(testId, level, month), iqcSnapshot(toIqc(old)), null);
  return { ok: true, value: null };
}

// ---------------------------------------------------------------------------
// EQA rounds
// ---------------------------------------------------------------------------

interface EqaDbRow {
  id: number;
  program_id: number;
  program_name: string;
  target_pct: unknown;
  warn_pct: unknown;
  provider: string;
  round_label: string;
  round_date: string;
  n_analytes: number;
  n_acceptable: number;
  score: string;
  remark: string;
  entered_by_name: string;
  updated_at: unknown;
}

const EQA_SELECT = `SELECT r.id, r.program_id, p.name AS program_name, p.target_pct, p.warn_pct, r.provider, r.round_label,
         r.round_date::text AS round_date, r.n_analytes, r.n_acceptable, r.score, r.remark, r.entered_by_name, r.updated_at
    FROM lab_eqa_round r JOIN lab_eqa_program p ON p.id = r.program_id`;

function toEqa(r: EqaDbRow): EqaRound {
  const acceptablePct = pctOf(n(r.n_acceptable), n(r.n_analytes));
  return {
    id: n(r.id),
    programId: n(r.program_id),
    programName: r.program_name,
    provider: r.provider,
    roundLabel: r.round_label,
    roundDate: r.round_date,
    nAnalytes: n(r.n_analytes),
    nAcceptable: n(r.n_acceptable),
    score: r.score,
    remark: r.remark,
    acceptablePct,
    status: eqaStatus(acceptablePct, n(r.target_pct), n(r.warn_pct)),
    enteredByName: r.entered_by_name,
    updatedAt: iso(r.updated_at),
  };
}

const eqaSnapshot = (r: EqaInput) => ({
  programId: r.programId, provider: r.provider, roundLabel: r.roundLabel, roundDate: r.roundDate,
  nAnalytes: r.nAnalytes, nAcceptable: r.nAcceptable, score: r.score, remark: r.remark,
});

/** Rounds dated from..to (inclusive), newest first. */
export async function listEqaRounds(db: Queryable, from: string, to: string): Promise<EqaRound[]> {
  const rows = await db.query<EqaDbRow>(`${EQA_SELECT} WHERE r.round_date BETWEEN $1::date AND $2::date ORDER BY r.round_date DESC, r.id DESC LIMIT 1000`, [from, to]);
  return rows.map(toEqa);
}

async function eqaById(db: Queryable, id: number, lock = false): Promise<EqaRound | null> {
  const [r] = await db.query<EqaDbRow>(`${EQA_SELECT} WHERE r.id = $1${lock ? " FOR UPDATE OF r" : ""}`, [id]);
  return r ? toEqa(r) : null;
}

async function eqaDuplicate(db: Queryable, input: EqaInput, exceptId: number | null): Promise<boolean> {
  const rows = await db.query(
    "SELECT 1 FROM lab_eqa_round WHERE program_id = $1 AND round_date = $2::date AND round_label = $3 AND id <> $4",
    [input.programId, input.roundDate, input.roundLabel, exceptId ?? 0],
  );
  return rows.length > 0;
}

export async function createEqa(tx: Queryable, input: EqaInput, actor: QualityActor): Promise<WriteResult<EqaRound>> {
  const prog = await tx.query("SELECT 1 FROM lab_eqa_program WHERE id = $1", [input.programId]);
  if (!prog.length) return { ok: false, error: "unknown_program" };
  if (await eqaDuplicate(tx, input, null)) return { ok: false, error: "conflict" };
  const [{ id }] = await tx.query<{ id: number }>(
    `INSERT INTO lab_eqa_round (program_id, provider, round_label, round_date, n_analytes, n_acceptable, score, remark, entered_by, entered_by_name)
     VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [input.programId, input.provider, input.roundLabel, input.roundDate, input.nAnalytes, input.nAcceptable, input.score, input.remark, actor.id, actor.name],
  );
  const round = (await eqaById(tx, n(id)))!;
  await audit(tx, actor, "lab_eqa_round", "insert", String(round.id), null, eqaSnapshot(round));
  return { ok: true, value: round };
}

export async function updateEqa(tx: Queryable, id: number, input: EqaInput, actor: QualityActor): Promise<WriteResult<EqaRound>> {
  const cur = await eqaById(tx, id, true);
  if (!cur) return { ok: false, error: "not_found" };
  const prog = await tx.query("SELECT 1 FROM lab_eqa_program WHERE id = $1", [input.programId]);
  if (!prog.length) return { ok: false, error: "unknown_program" };
  if (await eqaDuplicate(tx, input, id)) return { ok: false, error: "conflict" };
  await tx.query(
    `UPDATE lab_eqa_round SET program_id = $2, provider = $3, round_label = $4, round_date = $5::date, n_analytes = $6, n_acceptable = $7,
            score = $8, remark = $9, entered_by = $10, entered_by_name = $11, updated_at = now()
      WHERE id = $1`,
    [id, input.programId, input.provider, input.roundLabel, input.roundDate, input.nAnalytes, input.nAcceptable, input.score, input.remark, actor.id, actor.name],
  );
  const round = (await eqaById(tx, id))!;
  await audit(tx, actor, "lab_eqa_round", "update", String(id), eqaSnapshot(cur), eqaSnapshot(round));
  return { ok: true, value: round };
}

export async function deleteEqa(tx: Queryable, id: number, actor: QualityActor): Promise<WriteResult<null>> {
  const cur = await eqaById(tx, id, true);
  if (!cur) return { ok: false, error: "not_found" };
  await tx.query("DELETE FROM lab_eqa_round WHERE id = $1", [id]);
  await audit(tx, actor, "lab_eqa_round", "delete", String(id), eqaSnapshot(cur), null);
  return { ok: true, value: null };
}

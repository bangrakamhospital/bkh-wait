import type { Role } from "../auth/roles";

/**
 * Lab quality (IQC / EQA, db/027): formulas, validation of the entry forms
 * and the permission rule. Pure module (server, client and node:test).
 * README "Lab quality (IQC / EQA)" is the user-facing definition.
 *
 *   CV %      observed SD / observed mean x 100 (null when the mean is 0)
 *   Bias %    the entered bias %, else (observed mean - target mean) /
 *             target mean x 100 (null when the target mean is 0)
 *   per test  CV = mean of the CVs of its rows (levels x months of the
 *             period); |Bias| = mean of the |bias| of its rows (absolute
 *             first, so a +bias of level 1 cannot cancel a -bias of level 2)
 *   Sigma     (TEa - |Bias|) / CV, all in %
 *   IQC accepted %   1 - sum(rejected runs) / sum(runs)
 *   EQA acceptable % sum(acceptable analytes) / sum(analytes)
 *   EQA status       acceptable % >= programme target (95) pass, >= warn (80)
 *                    warn, below fail
 */

export const IQC_TARGET_PCT = 98;
export const EQA_TARGET_PCT = 95;
export const SIGMA_GOOD = 4;
export const QC_LEVELS = [1, 2, 3] as const;
export type QcLevel = (typeof QC_LEVELS)[number];

// ---------------------------------------------------------------------------
// formulas
// ---------------------------------------------------------------------------

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

export function cvPct(obsSd: number, obsMean: number): number | null {
  if (!finite(obsSd) || !finite(obsMean) || obsMean <= 0 || obsSd < 0) return null;
  return (obsSd / obsMean) * 100;
}

export function biasPct(obsMean: number, targetMean: number, entered?: number | null): number | null {
  if (finite(entered)) return entered;
  if (!finite(obsMean) || !finite(targetMean) || targetMean <= 0) return null;
  return ((obsMean - targetMean) / targetMean) * 100;
}

/** (TEa - |bias|) / CV; null without a positive CV. May be negative (bias beyond TEa). */
export function sigmaOf(teaPct: number, bias: number | null, cv: number | null): number | null {
  if (!finite(teaPct) || !finite(cv) || cv <= 0) return null;
  return (teaPct - Math.abs(finite(bias) ? bias : 0)) / cv;
}

export type SigmaRating = "world" | "good" | "fair" | "poor";

export function sigmaRating(sigma: number | null): SigmaRating | null {
  if (!finite(sigma)) return null;
  if (sigma >= 6) return "world";
  if (sigma >= 4) return "good";
  if (sigma >= 3) return "fair";
  return "poor";
}

export const SIGMA_RATING_LABEL: Record<SigmaRating, string> = {
  world: "World class",
  good: "ดี",
  fair: "พอใช้",
  poor: "ต้องปรับปรุง",
};

/**
 * Recommended Westgard rules by sigma ("Westgard Sigma Rules", N = control
 * measurements per run, R = runs).
 */
export function westgardRule(sigma: number | null): string {
  if (!finite(sigma)) return "-";
  if (sigma >= 6) return "1-3s (N=2, R=1)";
  if (sigma >= 5) return "1-3s / 2-2s / R-4s (N=2, R=1)";
  if (sigma >= 4) return "1-3s / 2-2s / R-4s / 4-1s (N=4, R=1 หรือ N=2, R=2)";
  if (sigma >= 3) return "1-3s / 2-2s / R-4s / 4-1s / 8x (N=4, R=2 หรือ N=2, R=4)";
  return "Multirule เต็มรูปแบบ + เพิ่มจำนวน QC และปรับปรุงวิธีตรวจ";
}

export const pctOf = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

/** 1 - rejected / runs, in % (one decimal); null without runs. */
export function iqcAcceptedPct(runs: number, rejected: number): number | null {
  return runs > 0 ? pctOf(runs - rejected, runs) : null;
}

export type EqaStatus = "pass" | "warn" | "fail";

export function eqaStatus(acceptablePct: number | null, targetPct: number, warnPct: number): EqaStatus | null {
  if (!finite(acceptablePct)) return null;
  if (acceptablePct >= targetPct) return "pass";
  if (acceptablePct >= warnPct) return "warn";
  return "fail";
}

export const EQA_STATUS_LABEL: Record<EqaStatus, string> = { pass: "ผ่าน", warn: "เฝ้าระวัง", fail: "ไม่ผ่าน" };

/** Per-test summary of IQC rows (levels x months): mean CV, mean |bias|, sigma. */
export function summarizeTest(
  teaPct: number,
  rows: readonly { obsMean: number; obsSd: number; targetMean: number; biasPct: number | null }[],
): { cv: number | null; bias: number | null; sigma: number | null; n: number } {
  const cvs: number[] = [];
  const biases: number[] = [];
  for (const r of rows) {
    const cv = cvPct(r.obsSd, r.obsMean);
    if (cv !== null) cvs.push(cv);
    const b = biasPct(r.obsMean, r.targetMean, r.biasPct);
    if (b !== null) biases.push(Math.abs(b));
  }
  const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
  const cv = mean(cvs);
  const bias = mean(biases);
  return { cv, bias, sigma: sigmaOf(teaPct, bias, cv), n: rows.length };
}

/** Round for display / transport (1 or 2 decimals). */
export const round = (v: number | null, d = 1): number | null => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

// ---------------------------------------------------------------------------
// permission
// ---------------------------------------------------------------------------

/**
 * Who may key in IQC / EQA and edit the test / programme masters:
 * admin always; staff only when listed in lab_editor; partner never.
 * Granting / revoking editors: admin only.
 */
export function canEditLabQuality(role: Role | null | undefined, isListedEditor: boolean): boolean {
  if (role === "admin") return true;
  return role === "staff" && isListedEditor;
}

// ---------------------------------------------------------------------------
// validation (server-side; the forms run the same rules for early feedback)
// ---------------------------------------------------------------------------

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isMonthKey = (v: unknown): v is string => typeof v === "string" && MONTH_RE.test(v) && v >= "2000-01" && v <= "2100-12";

export function isDateKey(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "2000-01-01" && v <= "2100-12-31";
}

class Invalid extends Error {}
const fail = (m: string): never => {
  throw new Invalid(m);
};

function text(body: Record<string, unknown>, key: string, label: string, max: number, required = false): string {
  const v = body[key];
  if (v === undefined || v === null) {
    if (required) fail(`กรุณากรอก${label}`);
    return "";
  }
  if (typeof v !== "string") return fail(`${label}ไม่ถูกต้อง`);
  const s = v.normalize("NFC").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (required && !s) fail(`กรุณากรอก${label}`);
  if (s.length > max) fail(`${label}ยาวเกิน ${max} ตัวอักษร`);
  return s;
}

/** A number from JSON (number or numeric string); "" / null -> null. */
function num(body: Record<string, unknown>, key: string, label: string, opts: { required?: boolean; min?: number; max?: number; gt?: number; int?: boolean } = {}): number | null {
  const raw = body[key];
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    if (opts.required) fail(`กรุณากรอก${label}`);
    return null;
  }
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^-?\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(n)) return fail(`${label}ต้องเป็นตัวเลข`);
  if (opts.int && !Number.isInteger(n)) fail(`${label}ต้องเป็นจำนวนเต็ม`);
  if (opts.gt !== undefined && !(n > opts.gt)) fail(`${label}ต้องมากกว่า ${opts.gt}`);
  if (opts.min !== undefined && n < opts.min) fail(`${label}ต้องไม่น้อยกว่า ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) fail(`${label}ต้องไม่เกิน ${opts.max}`);
  return n;
}

function bool(body: Record<string, unknown>, key: string, def: boolean): boolean {
  const v = body[key];
  if (v === undefined) return def;
  if (typeof v !== "boolean") fail("ค่าใช้งาน/ไม่ใช้งานไม่ถูกต้อง");
  return v as boolean;
}

function only(body: Record<string, unknown>, keys: readonly string[]) {
  const extra = Object.keys(body).filter((k) => !keys.includes(k));
  if (extra.length) fail("ข้อมูลที่ส่งมาไม่ถูกต้อง");
}

function run<T>(fn: () => T): Parsed<T> {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}

const MAX_VALUE = 1e9;

export interface IqcInput {
  testId: number;
  level: QcLevel;
  /** "YYYY-MM" */
  month: string;
  targetMean: number;
  targetSd: number | null;
  obsMean: number;
  obsSd: number;
  nRuns: number;
  nRejected: number;
  v13s: number | null;
  v22s: number | null;
  vR4s: number | null;
  v41s: number | null;
  v10x: number | null;
  biasPct: number | null;
  note: string;
}

export const IQC_KEYS = [
  "testId", "level", "month", "targetMean", "targetSd", "obsMean", "obsSd", "nRuns", "nRejected",
  "v13s", "v22s", "vR4s", "v41s", "v10x", "biasPct", "note",
] as const;

export function parseIqcInput(body: Record<string, unknown>): Parsed<IqcInput> {
  return run(() => {
    only(body, IQC_KEYS);
    const testId = num(body, "testId", "รายการตรวจ", { required: true, int: true, min: 1 })!;
    const level = num(body, "level", "ระดับ QC", { required: true, int: true, min: 1, max: 3 })! as QcLevel;
    if (!isMonthKey(body.month)) fail("เดือนต้องอยู่ในรูปแบบ YYYY-MM");
    const nRuns = num(body, "nRuns", "จำนวนรอบ (run)", { required: true, int: true, min: 1, max: 100000 })!;
    const nRejected = num(body, "nRejected", "จำนวนรอบที่ reject", { required: true, int: true, min: 0 })!;
    if (nRejected > nRuns) fail("จำนวนรอบที่ reject ต้องไม่เกินจำนวนรอบทั้งหมด");
    const v = (k: string, label: string) => num(body, k, label, { int: true, min: 0, max: 100000 });
    return {
      testId,
      level,
      month: body.month as string,
      targetMean: num(body, "targetMean", "Target mean", { required: true, min: 0, max: MAX_VALUE })!,
      targetSd: num(body, "targetSd", "Target SD", { gt: 0, max: MAX_VALUE }),
      obsMean: num(body, "obsMean", "Observed mean", { required: true, min: 0, max: MAX_VALUE })!,
      obsSd: num(body, "obsSd", "Observed SD", { required: true, gt: 0, max: MAX_VALUE })!,
      nRuns,
      nRejected,
      v13s: v("v13s", "1-3s"),
      v22s: v("v22s", "2-2s"),
      vR4s: v("vR4s", "R-4s"),
      v41s: v("v41s", "4-1s"),
      v10x: v("v10x", "10x"),
      biasPct: num(body, "biasPct", "Bias %", { min: -1000, max: 1000 }),
      note: text(body, "note", "หมายเหตุ", 500),
    };
  });
}

export interface EqaInput {
  programId: number;
  provider: string;
  roundLabel: string;
  /** "YYYY-MM-DD" */
  roundDate: string;
  nAnalytes: number;
  nAcceptable: number;
  score: string;
  remark: string;
}

export const EQA_KEYS = ["id", "programId", "provider", "roundLabel", "roundDate", "nAnalytes", "nAcceptable", "score", "remark"] as const;

export function parseEqaInput(body: Record<string, unknown>): Parsed<EqaInput> {
  return run(() => {
    only(body, EQA_KEYS);
    if (!isDateKey(body.roundDate)) fail("วันที่ของรอบต้องเป็นวันที่ที่ถูกต้อง (YYYY-MM-DD)");
    const nAnalytes = num(body, "nAnalytes", "จำนวนรายการ (analyte)", { required: true, int: true, min: 1, max: 10000 })!;
    const nAcceptable = num(body, "nAcceptable", "จำนวนรายการที่ยอมรับได้", { required: true, int: true, min: 0 })!;
    if (nAcceptable > nAnalytes) fail("จำนวนรายการที่ยอมรับได้ต้องไม่เกินจำนวนรายการทั้งหมด");
    return {
      programId: num(body, "programId", "โปรแกรม EQA", { required: true, int: true, min: 1 })!,
      provider: text(body, "provider", "ผู้จัด (provider)", 100),
      roundLabel: text(body, "roundLabel", "ชื่อรอบ", 40, true),
      roundDate: body.roundDate as string,
      nAnalytes,
      nAcceptable,
      score: text(body, "score", "คะแนน", 60),
      remark: text(body, "remark", "หมายเหตุ", 500),
    };
  });
}

export interface QcTestInput {
  code: string;
  name: string;
  unit: string;
  section: string;
  teaPct: number;
  active: boolean;
  sort: number;
}

export const TEST_KEYS = ["id", "code", "name", "unit", "section", "teaPct", "active", "sort"] as const;

export function parseTestInput(body: Record<string, unknown>): Parsed<QcTestInput> {
  return run(() => {
    only(body, TEST_KEYS);
    const code = text(body, "code", "รหัสรายการ", 20, true).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_.-]{0,19}$/.test(code)) fail("รหัสรายการใช้ได้เฉพาะ A-Z 0-9 _ . - (ไม่เกิน 20 ตัว)");
    return {
      code,
      name: text(body, "name", "ชื่อรายการ", 100, true),
      unit: text(body, "unit", "หน่วย", 30),
      section: text(body, "section", "งาน", 60),
      teaPct: num(body, "teaPct", "TEa %", { required: true, gt: 0, max: 100 })!,
      active: bool(body, "active", true),
      sort: num(body, "sort", "ลำดับ", { int: true, min: 0, max: 9999 }) ?? 0,
    };
  });
}

export interface EqaProgramInput {
  name: string;
  provider: string;
  targetPct: number;
  warnPct: number;
  active: boolean;
  sort: number;
}

export const PROGRAM_KEYS = ["id", "name", "provider", "targetPct", "warnPct", "active", "sort"] as const;

export function parseProgramInput(body: Record<string, unknown>): Parsed<EqaProgramInput> {
  return run(() => {
    only(body, PROGRAM_KEYS);
    const targetPct = num(body, "targetPct", "เกณฑ์ผ่าน %", { gt: 0, max: 100 }) ?? EQA_TARGET_PCT;
    const warnPct = num(body, "warnPct", "เกณฑ์เฝ้าระวัง %", { gt: 0, max: 100 }) ?? 80;
    if (warnPct > targetPct) fail("เกณฑ์เฝ้าระวังต้องไม่สูงกว่าเกณฑ์ผ่าน");
    return {
      name: text(body, "name", "ชื่อโปรแกรม", 100, true),
      provider: text(body, "provider", "ผู้จัด (provider)", 100),
      targetPct,
      warnPct,
      active: bool(body, "active", true),
      sort: num(body, "sort", "ลำดับ", { int: true, min: 0, max: 9999 }) ?? 0,
    };
  });
}

/** Principal id of lab_editor: "sso:<sub>" or a WAIT_USERS name. */
export function parsePrincipal(v: unknown): Parsed<string> {
  return run(() => {
    if (typeof v !== "string") return fail("ระบุผู้ใช้ไม่ถูกต้อง");
    const s = v.trim();
    if (!s || s.length > 300 || /[\u0000-\u001f\u007f\s]/.test(s)) fail("ระบุผู้ใช้ไม่ถูกต้อง");
    if (s.startsWith("code:")) fail("บัญชีบุคคลภายนอกกรอกข้อมูล Lab ไม่ได้");
    return s;
  });
}

/** Optional positive integer id from a JSON body / query. */
export function parseId(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : null;
}

// ---------------------------------------------------------------------------
// shapes shared by the entry API and the pages
// ---------------------------------------------------------------------------

export interface QcTest extends QcTestInput {
  id: number;
  updatedAt: string;
}

export interface EqaProgram extends EqaProgramInput {
  id: number;
  updatedAt: string;
}

export interface IqcRow extends IqcInput {
  enteredBy: string;
  enteredByName: string;
  updatedAt: string;
}

export interface EqaRound extends EqaInput {
  id: number;
  programName: string;
  acceptablePct: number | null;
  status: EqaStatus | null;
  enteredByName: string;
  updatedAt: string;
}

export interface LabEditor {
  principal: string;
  name: string;
  grantedByName: string;
  grantedAt: string;
}

/** Writer identity (from the session). */
export interface QualityActor {
  /** session username (principal id) */
  id: string;
  name: string;
  /** audit actor ("sso:<sub>:<name>", ...) */
  actor: string;
}

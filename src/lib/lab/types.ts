/**
 * Contract of the lab dashboard (/lab, public, aggregates only). Data:
 * db/026 wait.lab_day* (written by scripts/sync-lab.mjs and
 * scripts/backfill-lab.mjs; definitions in scripts/lib/hosxp-lab.mjs and
 * README "Lab definitions"). Read by src/lib/lab/dashboard.ts.
 * Tab "quality": db/027 (keyed in at /lab/entry), src/lib/lab/quality-read.ts.
 */

import type { EqaStatus, SigmaRating } from "./quality";

export const LAB_DEPTS = ["OPD", "IPD", "ER"] as const;
export type LabDept = (typeof LAB_DEPTS)[number];

export const LAB_DEPT_LABEL: Record<LabDept, string> = { OPD: "ผู้ป่วยนอก (OPD)", IPD: "ผู้ป่วยใน (IPD)", ER: "ห้องฉุกเฉิน (ER)" };

/**
 * Target of the receive -> report time per department (minutes). OPD 60 min
 * is the hospital's target; IPD and ER are defaults to be confirmed by the
 * lab (the histograms are stored, so a new target needs no recomputation).
 */
export const LAB_TAT_TARGET_MIN: Record<LabDept, number> = { OPD: 60, IPD: 60, ER: 30 };

/** Test groups of the TAT table (codes of scripts/lib/hosxp-lab.mjs TEST_GROUPS), in display order. */
export const LAB_TEST_GROUPS: readonly { code: string; label: string }[] = [
  { code: "ALL", label: "ทุกใบสั่ง (ฟอร์มประจำ)" },
  { code: "CBC", label: "CBC" },
  { code: "DM_LIPID", label: "FBS / HbA1c / Lipid" },
  { code: "RENAL", label: "BUN / Creatinine / eGFR" },
  { code: "ELYTE", label: "Electrolyte" },
  { code: "LFT", label: "LFT" },
  { code: "UA", label: "UA" },
  { code: "COAG", label: "PT / INR / PTT" },
  { code: "TROP", label: "Troponin" },
  { code: "THYROID", label: "TSH / FT4 / FT3" },
];

/** Rows of the per-test table of critical / abnormal results. */
export const LAB_ITEM_ROWS = 30;

/** Cells with 1..LAB_MIN_N-1 are shown as "<5" (per-test results and TAT of small groups). */
export const LAB_MIN_N = 5;

export const LAB_TABS = [
  { key: "overview", label: "ภาพรวม" },
  { key: "tat", label: "ปริมาณงาน & TAT" },
  { key: "cancel", label: "ยกเลิก/สั่งซ้ำ" },
  { key: "critical", label: "ค่าวิกฤต/ผลผิดปกติ" },
  { key: "income", label: "รายได้" },
  { key: "quality", label: "คุณภาพ IQC/EQA" },
] as const;
export type LabTab = (typeof LAB_TABS)[number]["key"];

export type LabMode = "month" | "fy" | "range";

export interface LabPeriod {
  mode: LabMode;
  /** First and last day shown (cut to the computed days). */
  from: string;
  to: string;
  /** Fiscal year (Buddhist era) of `to`; its computed part. */
  fyBE: number;
  fyFrom: string;
  fyTo: string;
}

/** [minute, count] pairs of a receive -> report histogram, minutes ascending. */
export type Histogram = [number, number][];

export interface LabKpis {
  /** Computed days in the range. */
  days: number;
  orders: number;
  items: number;
  /** OPD orders measured (group ALL) and the share within LAB_TAT_TARGET_MIN.OPD. */
  opdN: number;
  opdWithinPct: number | null;
  medianMin: Record<LabDept, number | null>;
  aborted: number;
  /** aborted / (orders + aborted) x 100. */
  abortPct: number | null;
  critical: number;
  abnormal: number;
  resulted: number;
  /** abnormal / resulted x 100. */
  abnormalPct: number | null;
}

export interface LabMonth {
  /** "YYYY-MM" */
  key: string;
  days: number;
  orders: Record<LabDept, number>;
  items: number;
  opdN: number;
  opdWithin: number;
  aborted: Record<string, number>;
  abortedTotal: number;
  critical: number;
  abnormal: number;
  resulted: number;
  incomeOpd: number;
  incomeIpd: number;
}

export interface LabTatRow {
  group: string;
  label: string;
  dept: LabDept;
  target: number;
  eligible: number;
  n: number;
  dropped: number;
  clamped: number;
  /** null when n = 0 or suppressed. */
  median: number | null;
  p90: number | null;
  withinPct: number | null;
  suppressed: boolean;
}

export interface LabHeatmap {
  /** Computed days of each ISO weekday (index 0 = Monday). */
  days: number[];
  /** Average orders received per hour: [weekday 0-6][hour 0-23]. */
  avg: number[][];
  max: number;
}

export interface LabCode {
  code: number;
  name: string;
}

export interface LabItemRow {
  code: number;
  name: string;
  items: number;
  resulted: number;
  /** null = suppressed (1..4). */
  abnormal: number | null;
  critical: number | null;
  abnormalPct: number | null;
}

export interface LabIncomeGroup {
  code: string;
  name: string;
  opd: number;
  ipd: number;
  total: number;
  items: number;
}

export interface LabFormRow {
  formId: number;
  name: string;
  orders: Record<LabDept, number>;
  total: number;
  items: number;
}

/** One test of the Six Sigma table (IQC rows of the period). */
export interface LabSigmaRow {
  testId: number;
  code: string;
  name: string;
  unit: string;
  section: string;
  teaPct: number;
  /** IQC rows (levels x months) used. */
  n: number;
  runs: number;
  rejected: number;
  /** mean |bias| %, mean CV %, sigma; null when not computable. */
  bias: number | null;
  cv: number | null;
  sigma: number | null;
  rating: SigmaRating | null;
  rule: string;
}

export interface LabEqaProgramRow {
  programId: number;
  name: string;
  targetPct: number;
  warnPct: number;
  /** Rounds dated in the period / in the whole fiscal year. */
  rounds: number;
  roundsFy: number;
  analytes: number;
  acceptable: number;
  acceptablePct: number | null;
  status: EqaStatus | null;
  failedRounds: number;
  /** Newest round of the period. */
  lastLabel: string | null;
  lastDate: string | null;
}

export interface LabQualityMonth {
  /** "YYYY-MM" */
  key: string;
  runs: number;
  rejected: number;
  iqcPct: number | null;
  analytes: number;
  acceptable: number;
  eqaPct: number | null;
}

export interface LabQuality {
  /** db/027 applied. */
  available: boolean;
  /** Anything entered in the period. */
  hasData: boolean;
  /** Days the figures cover (month / fiscal year: the whole calendar span). */
  from: string;
  to: string;
  runs: number;
  rejected: number;
  iqcPct: number | null;
  analytes: number;
  acceptable: number;
  eqaPct: number | null;
  roundsTotal: number;
  roundsFailed: number;
  sigmaGood: number;
  sigmaTotal: number;
  sigma: LabSigmaRow[];
  programs: LabEqaProgramRow[];
  /** The 12 months of the fiscal year. */
  months: LabQualityMonth[];
}

export interface LabDashboard {
  period: LabPeriod;
  tab: LabTab;
  minDate: string;
  maxDate: string;
  /** Newest computed_at of the shown days (ISO), null without days. */
  computedAt: string | null;
  kpis: { period: LabKpis; fy: LabKpis };
  months: LabMonth[];
  abortTypes: LabCode[];
  tat: LabTatRow[];
  heatmap: LabHeatmap;
  forms: LabFormRow[];
  abortsPeriod: (LabCode & { orders: number })[];
  reasons: (LabCode & { orders: number; items: number })[];
  itemsPeriod: LabItemRow[];
  income: { groups: LabIncomeGroup[]; opd: number; ipd: number; total: number };
  /** Only for tab "quality" (null otherwise). */
  quality: LabQuality | null;
}

export type LabResult =
  | { status: "ok"; data: LabDashboard; notice: string | null }
  | { status: "empty"; message: string };

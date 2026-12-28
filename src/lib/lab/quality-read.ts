import "server-only";

import type { Queryable } from "@/lib/db/pg";

import { fiscalRange, monthsOf } from "./period";
import { eqaStatus, iqcAcceptedPct, pctOf, round, SIGMA_GOOD, sigmaRating, summarizeTest, westgardRule } from "./quality";
import { hasQualityTables } from "./quality-store";
import type { LabEqaProgramRow, LabPeriod, LabQuality, LabQualityMonth, LabSigmaRow } from "./types";

/**
 * Tab "quality" of /lab (public, aggregates of what the lab keyed in at
 * /lab/entry, db/027; no person data). Read-only, $n parameters only.
 *
 * Period: IQC is monthly, so a month is in when it overlaps the period;
 * for the month / fiscal-year modes the whole calendar month / fiscal year
 * is used (not cut to the HOSxP days of db/026: EQA rounds of today count).
 * EQA rounds by round_date. The chart always shows the 12 months of the
 * fiscal year of the period.
 */

export function qualityRange(p: Pick<LabPeriod, "mode" | "from" | "to" | "fyBE">): { from: string; to: string } {
  if (p.mode === "fy") return fiscalRange(p.fyBE);
  if (p.mode === "month") {
    const [y, m] = p.from.slice(0, 7).split("-").map(Number);
    return { from: `${p.from.slice(0, 7)}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
  }
  return { from: p.from, to: p.to };
}

const emptyQuality = (from: string, to: string, months: LabQualityMonth[], available: boolean): LabQuality => ({
  available,
  hasData: false,
  from,
  to,
  runs: 0,
  rejected: 0,
  iqcPct: null,
  analytes: 0,
  acceptable: 0,
  eqaPct: null,
  roundsTotal: 0,
  roundsFailed: 0,
  sigmaGood: 0,
  sigmaTotal: 0,
  sigma: [],
  programs: [],
  months,
});

export async function loadLabQuality(db: Queryable, period: LabPeriod): Promise<LabQuality> {
  const { from, to } = qualityRange(period);
  const fy = fiscalRange(period.fyBE);
  const blankMonths: LabQualityMonth[] = monthsOf(fy.from, fy.to).map((key) => ({
    key,
    runs: 0,
    rejected: 0,
    iqcPct: null,
    analytes: 0,
    acceptable: 0,
    eqaPct: null,
  }));
  if (!(await hasQualityTables(db))) return emptyQuality(from, to, blankMonths, false);

  // months of the period: first day of each overlapping month
  const mFrom = `${from.slice(0, 7)}-01`;
  const mTo = `${to.slice(0, 7)}-01`;

  const [iqcRows, eqaRows, iqcMonthly, eqaMonthly, fyRounds] = await Promise.all([
    db.query<{
      test_id: number; code: string; name: string; unit: string; section: string; tea_pct: unknown;
      target_mean: unknown; obs_mean: unknown; obs_sd: unknown; bias_pct: unknown; n_runs: number; n_rejected: number;
    }>(
      `SELECT t.id AS test_id, t.code, t.name, t.unit, t.section, t.tea_pct, q.target_mean, q.obs_mean, q.obs_sd, q.bias_pct, q.n_runs, q.n_rejected
         FROM lab_iqc_month q JOIN lab_qc_test t ON t.id = q.test_id
        WHERE q.month BETWEEN $1::date AND $2::date
        ORDER BY t.sort, t.code, q.level, q.month`,
      [mFrom, mTo],
    ),
    db.query<{ program_id: number; name: string; sort: number; target_pct: unknown; warn_pct: unknown; round_label: string; round_date: string; n_analytes: number; n_acceptable: number }>(
      `SELECT p.id AS program_id, p.name, p.sort, p.target_pct, p.warn_pct, r.round_label, r.round_date::text AS round_date, r.n_analytes, r.n_acceptable
         FROM lab_eqa_round r JOIN lab_eqa_program p ON p.id = r.program_id
        WHERE r.round_date BETWEEN $1::date AND $2::date
        ORDER BY p.sort, p.name, r.round_date DESC, r.id DESC`,
      [from, to],
    ),
    db.query<{ m: string; runs: number; rejected: number }>(
      `SELECT to_char(month, 'YYYY-MM') AS m, sum(n_runs)::int AS runs, sum(n_rejected)::int AS rejected
         FROM lab_iqc_month WHERE month BETWEEN $1::date AND $2::date GROUP BY 1`,
      [fy.from, fy.to],
    ),
    db.query<{ m: string; analytes: number; acceptable: number }>(
      `SELECT to_char(round_date, 'YYYY-MM') AS m, sum(n_analytes)::int AS analytes, sum(n_acceptable)::int AS acceptable
         FROM lab_eqa_round WHERE round_date BETWEEN $1::date AND $2::date GROUP BY 1`,
      [fy.from, fy.to],
    ),
    db.query<{ program_id: number; n: number }>(
      "SELECT program_id, count(*)::int AS n FROM lab_eqa_round WHERE round_date BETWEEN $1::date AND $2::date GROUP BY 1",
      [fy.from, fy.to],
    ),
  ]);

  // ---- Six Sigma per test
  const byTest = new Map<number, { head: (typeof iqcRows)[number]; rows: (typeof iqcRows)[number][] }>();
  for (const r of iqcRows) {
    const id = Number(r.test_id);
    if (!byTest.has(id)) byTest.set(id, { head: r, rows: [] });
    byTest.get(id)!.rows.push(r);
  }
  const sigma: LabSigmaRow[] = [...byTest.entries()].map(([testId, { head, rows }]) => {
    const tea = Number(head.tea_pct);
    const s = summarizeTest(
      tea,
      rows.map((r) => ({
        obsMean: Number(r.obs_mean),
        obsSd: Number(r.obs_sd),
        targetMean: Number(r.target_mean),
        biasPct: r.bias_pct === null ? null : Number(r.bias_pct),
      })),
    );
    return {
      testId,
      code: head.code,
      name: head.name,
      unit: head.unit,
      section: head.section,
      teaPct: tea,
      n: s.n,
      runs: rows.reduce((a, r) => a + Number(r.n_runs), 0),
      rejected: rows.reduce((a, r) => a + Number(r.n_rejected), 0),
      bias: round(s.bias, 2),
      cv: round(s.cv, 2),
      sigma: round(s.sigma, 2),
      rating: sigmaRating(s.sigma),
      rule: westgardRule(s.sigma),
    };
  });
  const runs = sigma.reduce((a, r) => a + r.runs, 0);
  const rejected = sigma.reduce((a, r) => a + r.rejected, 0);
  const withSigma = sigma.filter((r) => r.sigma !== null);

  // ---- EQA per programme
  const fyCount = new Map(fyRounds.map((r) => [Number(r.program_id), Number(r.n)]));
  const progs = new Map<number, LabEqaProgramRow>();
  for (const r of eqaRows) {
    const id = Number(r.program_id);
    let p = progs.get(id);
    if (!p) {
      p = {
        programId: id,
        name: r.name,
        targetPct: Number(r.target_pct),
        warnPct: Number(r.warn_pct),
        rounds: 0,
        roundsFy: fyCount.get(id) ?? 0,
        analytes: 0,
        acceptable: 0,
        acceptablePct: null,
        status: null,
        failedRounds: 0,
        lastLabel: r.round_label,
        lastDate: r.round_date,
      };
      progs.set(id, p);
    }
    p.rounds += 1;
    p.analytes += Number(r.n_analytes);
    p.acceptable += Number(r.n_acceptable);
    if (eqaStatus(pctOf(Number(r.n_acceptable), Number(r.n_analytes)), p.targetPct, p.warnPct) === "fail") p.failedRounds += 1;
  }
  const programs = [...progs.values()].map((p) => {
    const acceptablePct = pctOf(p.acceptable, p.analytes);
    return { ...p, acceptablePct, status: eqaStatus(acceptablePct, p.targetPct, p.warnPct) };
  });
  const analytes = programs.reduce((a, p) => a + p.analytes, 0);
  const acceptable = programs.reduce((a, p) => a + p.acceptable, 0);

  // ---- monthly series of the fiscal year
  const iqcM = new Map(iqcMonthly.map((r) => [r.m, r]));
  const eqaM = new Map(eqaMonthly.map((r) => [r.m, r]));
  const months = blankMonths.map((m) => {
    const i = iqcM.get(m.key);
    const e = eqaM.get(m.key);
    const mRuns = Number(i?.runs ?? 0);
    const mRej = Number(i?.rejected ?? 0);
    const mAn = Number(e?.analytes ?? 0);
    const mAcc = Number(e?.acceptable ?? 0);
    return { key: m.key, runs: mRuns, rejected: mRej, iqcPct: iqcAcceptedPct(mRuns, mRej), analytes: mAn, acceptable: mAcc, eqaPct: pctOf(mAcc, mAn) };
  });

  return {
    available: true,
    hasData: iqcRows.length > 0 || eqaRows.length > 0,
    from,
    to,
    runs,
    rejected,
    iqcPct: iqcAcceptedPct(runs, rejected),
    analytes,
    acceptable,
    eqaPct: pctOf(acceptable, analytes),
    roundsTotal: eqaRows.length,
    roundsFailed: programs.reduce((a, p) => a + p.failedRounds, 0),
    sigmaGood: withSigma.filter((r) => (r.sigma ?? 0) >= SIGMA_GOOD).length,
    sigmaTotal: withSigma.length,
    sigma,
    programs,
    months,
  };
}

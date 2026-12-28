import { eqaStatus, iqcAcceptedPct, pctOf, sigmaRating, westgardRule } from "@/lib/lab/quality";
import { buildHeatmap, buildKpis, pct, type RangeSums } from "@/lib/lab/stats";
import {
  LAB_TAT_TARGET_MIN,
  LAB_TEST_GROUPS,
  type Histogram,
  type LabDashboard,
  type LabEqaProgramRow,
  type LabMonth,
  type LabQuality,
  type LabSigmaRow,
  type LabTab,
  type LabTatRow,
} from "@/lib/lab/types";

/*
 * SYNTHETIC data for the dev-only preview (/lab/preview): made-up numbers
 * and codes, never figures of the hospital. Used to look at the layout of
 * /lab without PostgreSQL / HOSxP.
 */

/** A histogram around `center` minutes. */
function hist(center: number, n: number): Histogram {
  const out: Histogram = [];
  for (let m = Math.max(0, center - 30); m <= center + 60; m += 5) {
    const c = Math.round(n * Math.exp(-((m - center) ** 2) / 400) / 6);
    if (c > 0) out.push([m, c]);
  }
  return out;
}

const months: LabMonth[] = ["2026-10", "2026-11", "2026-12"].map((key, i) => ({
  key,
  days: i === 2 ? 20 : 30,
  orders: { OPD: 9000 + i * 500, IPD: 1500 + i * 100, ER: 1800 - i * 50 },
  items: 120000 + i * 6000,
  opdN: 8000 + i * 400,
  opdWithin: 4200 + i * 500,
  aborted: { "1": 150 + i * 10, "2": 40, "3": 30 + i * 5, "4": 10 },
  abortedTotal: 230 + i * 15,
  critical: 200 + i * 20,
  abnormal: 12000 + i * 500,
  resulted: 90000 + i * 3000,
  incomeOpd: 3_000_000 + i * 100_000,
  incomeIpd: 700_000 + i * 50_000,
}));

const sums = (k: number): RangeSums => ({
  days: 20 * k,
  orders: 12000 * k,
  items: 130000 * k,
  allHist: { OPD: hist(55, 900 * k), IPD: hist(25, 150 * k), ER: hist(12, 160 * k) },
  aborted: 250 * k,
  critical: 220 * k,
  abnormal: 13000 * k,
  resulted: 95000 * k,
});

function tatRows(): LabTatRow[] {
  const rows: LabTatRow[] = [];
  LAB_TEST_GROUPS.forEach((g, gi) => {
    for (const dept of ["OPD", "IPD", "ER"] as const) {
      const n = dept === "OPD" ? 800 - gi * 70 : gi === 8 && dept === "IPD" ? 3 : 120 - gi * 10;
      const small = n > 0 && n < 5;
      const target = LAB_TAT_TARGET_MIN[dept];
      const median = (dept === "OPD" ? 50 : dept === "IPD" ? 25 : 12) + gi * 2;
      rows.push({
        group: g.code,
        label: g.label,
        dept,
        target,
        eligible: n + 10,
        n,
        dropped: 2,
        clamped: 5,
        median: small ? null : median,
        p90: small ? null : median * 2,
        withinPct: small ? null : pct(Math.round(n * (median <= target ? 0.7 : 0.4)), n),
        suppressed: small,
      });
    }
  });
  return rows;
}

const days = Array.from({ length: 28 }, (_, i) => {
  const day = `2026-12-${String(i + 1).padStart(2, "0")}`;
  const weekend = [5, 6].includes(i % 7);
  return { day, hours: Array.from({ length: 24 }, (_, h) => (h >= 7 && h <= 15 ? (weekend ? 8 : 40 + (h === 8 ? 60 : 0)) : 3)) };
});

/** Synthetic IQC / EQA figures (made up, not hospital data). */
function quality(): LabQuality {
  const tests: [string, number, number, number][] = [
    ["Glucose", 8, 1.2, 1.4],
    ["Creatinine", 10, 2.5, 3.1],
    ["Sodium", 2.9, 0.4, 1.1],
    ["Hemoglobin", 4, 0.8, 1.3],
    ["Platelet", 25, 3, 4.5],
  ];
  const sigma: LabSigmaRow[] = tests.map(([name, tea, bias, cv], i) => {
    const s = Math.round(((tea - bias) / cv) * 100) / 100;
    return { testId: i + 1, code: name.slice(0, 4).toUpperCase(), name, unit: "", section: i < 3 ? "เคมีคลินิก" : "โลหิตวิทยา", teaPct: tea, n: 6, runs: 120, rejected: i, bias, cv, sigma: s, rating: sigmaRating(s), rule: westgardRule(s) };
  });
  const prog = (programId: number, name: string, rounds: number, analytes: number, acceptable: number): LabEqaProgramRow => {
    const p = pctOf(acceptable, analytes);
    return { programId, name, targetPct: 95, warnPct: 80, rounds, roundsFy: rounds + 1, analytes, acceptable, acceptablePct: p, status: eqaStatus(p, 95, 80), failedRounds: p !== null && p < 80 ? 1 : 0, lastLabel: "รอบที่ 1", lastDate: "2026-12-10" };
  };
  const programs = [prog(1, "เคมีคลินิก", 1, 20, 19), prog(2, "โลหิตวิทยา", 1, 8, 7), prog(3, "HbA1c", 1, 5, 3)];
  const months = ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09"].map((key, i) => {
    const runs = i < 3 ? 600 : 0;
    const rejected = i < 3 ? 6 + i * 3 : 0;
    const analytes = i < 3 ? 30 : 0;
    const acceptable = i < 3 ? 27 + i : 0;
    return { key, runs, rejected, iqcPct: iqcAcceptedPct(runs, rejected), analytes, acceptable, eqaPct: pctOf(acceptable, analytes) };
  });
  return {
    available: true,
    hasData: true,
    from: "2026-12-01",
    to: "2026-12-31",
    runs: 600,
    rejected: 10,
    iqcPct: iqcAcceptedPct(600, 10),
    analytes: 33,
    acceptable: 29,
    eqaPct: pctOf(29, 33),
    roundsTotal: 3,
    roundsFailed: 1,
    sigmaGood: sigma.filter((r) => (r.sigma ?? 0) >= 4).length,
    sigmaTotal: sigma.length,
    sigma,
    programs,
    months,
  };
}

export function previewLab(tab: LabTab): LabDashboard {
  return {
    period: { mode: "month", from: "2026-12-01", to: "2026-12-20", fyBE: 2570, fyFrom: "2026-10-01", fyTo: "2026-12-20" },
    tab,
    minDate: "2025-10-01",
    maxDate: "2026-12-20",
    computedAt: "2026-12-21T01:41:00.000Z",
    kpis: { period: buildKpis(sums(1), 60), fy: buildKpis(sums(4), 60) },
    months,
    abortTypes: [
      { code: 1, name: "สั่งซ้ำ" },
      { code: 2, name: "ไม่มี Specimen" },
      { code: 3, name: "สั่งผิด" },
      { code: 4, name: "ผู้ป่วยไม่มาตามนัด" },
    ],
    tat: tatRows(),
    heatmap: buildHeatmap(days),
    forms: [
      { formId: 16, name: "03 - CHEMISTRY", orders: { OPD: 5000, IPD: 600, ER: 500 }, total: 6100, items: 50000 },
      { formId: 12, name: "01 - HEMOTOLOGY", orders: { OPD: 1800, IPD: 500, ER: 450 }, total: 2750, items: 90000 },
      { formId: 15, name: "02 - MICROSCOPY", orders: { OPD: 2500, IPD: 200, ER: 250 }, total: 2950, items: 45000 },
      { formId: 3, name: "08 - EXTERNAL LAB", orders: { OPD: 250, IPD: 200, ER: 150 }, total: 600, items: 2000 },
    ],
    abortsPeriod: [
      { code: 1, name: "สั่งซ้ำ", orders: 160 },
      { code: 2, name: "ไม่มี Specimen", orders: 40 },
      { code: 3, name: "สั่งผิด", orders: 40 },
      { code: 4, name: "ผู้ป่วยไม่มาตามนัด", orders: 10 },
    ],
    reasons: [
      { code: 1, name: "แพทย์ยืนยันสั่งซ้ำ", orders: 50, items: 60 },
      { code: 2, name: "ต้องการผลล่าสุด", orders: 80, items: 100 },
    ],
    itemsPeriod: [
      { code: 1, name: "รายการ ก", items: 6000, resulted: 5900, abnormal: 1800, critical: 40, abnormalPct: 30.5 },
      { code: 2, name: "รายการ ข", items: 4000, resulted: 3900, abnormal: 2000, critical: 35, abnormalPct: 51.3 },
      { code: 3, name: "รายการ ค", items: 200, resulted: 200, abnormal: 60, critical: null, abnormalPct: 30 },
      { code: 4, name: "รายการ ง", items: 90, resulted: 90, abnormal: null, critical: null, abnormalPct: null },
    ],
    income: {
      groups: [
        { code: "UC", name: "สิทธิ UC", opd: 2_500_000, ipd: 500_000, total: 3_000_000, items: 30000 },
        { code: "OFC", name: "สิทธิข้าราชการ", opd: 300_000, ipd: 80_000, total: 380_000, items: 2500 },
        { code: "SSS", name: "สิทธิประกันสังคม", opd: 200_000, ipd: 20_000, total: 220_000, items: 2000 },
      ],
      opd: 3_000_000,
      ipd: 600_000,
      total: 3_600_000,
    },
    quality: tab === "quality" ? quality() : null,
  };
}

import { buildBottleneck, type BottleneckHourRow, type BottleneckStageRow } from "@/lib/opd/bottleneck-stats";
import type { BottleneckMeasureKey, OpdBottleneck } from "@/lib/opd/bottleneck-types";
import type { ClinicWait, OpdBoard, OpdFlowKey, WaitSegment } from "@/lib/opd/types";

/*
 * SYNTHETIC data for the dev-only preview (/opd/preview): made-up numbers,
 * names and codes, never figures of the hospital. Used to look at the
 * bottleneck section and the 3D hall without PostgreSQL / HOSxP.
 */

const DAY = "2026-12-17";
const NOW = "2026-12-17T10:30:00+07:00";

const seg = (median: number | null, n: number): WaitSegment => ({
  avgMinutes: median,
  medianMinutes: median,
  p90Minutes: median === null ? null : median * 1.8,
  n,
  excluded: 0,
  base: n,
});

function clinic(code: string, name: string, waiting: number, forDoctor: number, seen: number, est: number | null, doctors: number): ClinicWait {
  return {
    clinicCode: code,
    clinicName: name,
    waitingNow: waiting,
    waitingForDoctor: forDoctor,
    labWaiting: Math.floor(forDoctor / 4),
    labDetail: null,
    longestWaitMinutes: 150,
    seenToday: seen,
    avgWaitMinutes: 80,
    medianWaitMinutes: 75,
    p90WaitMinutes: 140,
    doctorsActive: doctors,
    seenLastHour: Math.round(seen / 4),
    estimatedWaitMinutes: est,
    screenToDoctor: seg(est, seen),
    doctorToRx: seg(18, seen),
    longestScreenWaitMinutes: 120,
    longestScreenWaitLab: false,
    estimatedDoctorWaitMinutes: est,
  };
}

const clinics: ClinicWait[] = [
  clinic("X01", "ห้องตรวจโรคทั่วไป (ตัวอย่าง)", 30, 22, 80, 95, 3),
  clinic("X02", "คลินิกโรคเรื้อรัง (ตัวอย่าง)", 18, 14, 40, 70, 2),
  clinic("X03", "ห้องตรวจเด็ก (ตัวอย่าง)", 6, 4, 15, 25, 1),
  clinic("X04", "คลินิกสุขภาพจิต (ตัวอย่าง)", 3, 2, 6, 40, 1),
  clinic("X05", "ห้องตรวจศัลยกรรม (ตัวอย่าง)", 5, 4, 12, 35, 1),
];

const buckets: [OpdFlowKey, string, number][] = [
  ["screening", "รอซักประวัติ/คัดกรอง", 18],
  ["doctor", "รอพบแพทย์", 46],
  ["after_doctor", "พบแพทย์แล้ว รอขั้นตอนต่อ", 18],
  ["lab", "ห้อง Lab / X-ray", 35],
  ["services", "ทันตกรรม / ตา / กายภาพ / คลินิกอื่น", 14],
  ["pharmacy", "ห้องยา / การเงิน", 15],
  ["done", "กลับบ้านแล้ว", 210],
  ["er", "ห้องฉุกเฉิน (ER)", 12],
  ["admit", "Admit", 4],
  ["offsite", "นอกสถานที่", 0],
  ["other", "อื่นๆ / ค้างในระบบ", 3],
];

export const previewBoard: OpdBoard = {
  asOf: new Date(NOW).toISOString(),
  stale: false,
  date: DAY,
  flow: {
    total: buckets.reduce((n, b) => n + b[2], 0),
    buckets: buckets.map(([key, label, count]) => ({ key, label, count })),
    asOf: new Date(NOW).toISOString(),
  },
  clinics,
  hourly: [6, 7, 8, 9, 10].map((hour, i) => ({
    hour,
    arrived: [60, 120, 90, 50, 20][i],
    seen: [0, 30, 55, 60, 25][i],
    avgWaitMinutes: [null, 60, 80, 95, 100][i],
    avgScreenWaitMinutes: [null, 25, 40, 55, 62][i],
  })),
  totals: {
    waitingNow: 62,
    waitingForDoctor: 46,
    labWaiting: 11,
    labDetail: null,
    seenToday: 153,
    avgWaitMinutes: 80,
    medianWaitMinutes: 75,
    p90WaitMinutes: 140,
    longestWaitMinutes: 150,
    screenToDoctor: seg(41, 153),
    doctorToRx: seg(18, 70),
    longestScreenWaitMinutes: 140,
    longestScreenWaitLab: false,
  },
};

type S = Omit<BottleneckStageRow, "dep_code" | "stage" | "target_min">;
const TARGET: Record<BottleneckMeasureKey, number> = { screen: 60, doctor: 60, exam: 30, post: 60, lab: 60, drug: 30, total: 120 };
// [wip, over, p50, p90, max, 1hAgo, in1h, out1h, doneN, doneAvg, p50, p90, doneOver, done1hN, done1hP50]
type T = [number, number, number | null, number | null, number | null, number, number, number, number, number, number | null, number | null, number, number, number | null];
const row = (t: T): S => ({
  wip: t[0],
  wip_over: t[1],
  wip_age_p50: t[2],
  wip_age_p90: t[3],
  wip_age_max: t[4],
  wip_1h_ago: t[5],
  in_1h: t[6],
  out_1h: t[7],
  done_n: t[8],
  done_sec: t[8] * t[9] * 60,
  done_neg: 0,
  done_p50: t[10],
  done_p90: t[11],
  done_over: t[12],
  done_1h_n: t[13],
  done_1h_p50: t[14],
});

const hospital: Record<BottleneckMeasureKey, T> = {
  screen: [18, 4, 22, 48, 75, 25, 40, 47, 310, 35, 31, 70, 52, 47, 26],
  doctor: [46, 21, 52, 96, 140, 31, 44, 29, 160, 41, 38, 88, 30, 29, 67],
  exam: [6, 0, 4, 9, 12, 5, 29, 28, 150, 5, 4, 9, 0, 28, 4],
  post: [12, 2, 15, 48, 70, 10, 0, 0, 0, 0, null, null, 0, 0, null],
  lab: [21, 3, 35, 58, 80, 18, 26, 23, 120, 48, 45, 70, 22, 23, 47],
  drug: [9, 1, 12, 25, 34, 7, 24, 22, 70, 18, 16, 33, 8, 22, 17],
  total: [112, 37, 85, 160, 230, 108, 40, 22, 68, 128, 121, 190, 35, 22, 125],
};

const deps: [string, string, Partial<Record<BottleneckMeasureKey, T>>][] = [
  ["A61", "A61-จุดซักประวัติทั่วไป (ตัวอย่าง)", {
    screen: [10, 3, 25, 50, 75, 14, 22, 26, 180, 36, 32, 72, 30, 26, 27],
    doctor: [28, 15, 60, 110, 140, 18, 25, 15, 90, 45, 42, 95, 20, 15, 75],
    total: [60, 25, 90, 170, 230, 55, 22, 12, 40, 130, 125, 200, 22, 12, 130],
  }],
  ["A62", "A62-คลินิกโรคเรื้อรัง (ตัวอย่าง)", {
    screen: [6, 1, 20, 40, 60, 8, 12, 14, 100, 30, 28, 60, 15, 14, 22],
    doctor: [14, 5, 40, 70, 95, 9, 14, 9, 55, 35, 33, 70, 8, 9, 50],
    lab: [12, 2, 38, 60, 80, 10, 15, 13, 70, 50, 47, 72, 14, 13, 50],
    total: [35, 9, 80, 150, 200, 33, 12, 7, 20, 125, 118, 180, 10, 7, 120],
  }],
  ["A07", "A07-งานชันสูตร (ตัวอย่าง)", {
    lab: [7, 1, 30, 50, 70, 6, 9, 8, 45, 44, 40, 65, 7, 8, 42],
  }],
  ["A20", "A20-คลินิกสุขภาพจิต (ตัวอย่าง)", {
    doctor: [3, 1, 45, 80, 80, 2, 3, 2, 8, 40, 38, 70, 1, 2, 50],
  }],
  ["A32", "A32-ห้องตรวจศัลยกรรม (ตัวอย่าง)", {
    doctor: [1, 0, 20, 20, 20, 2, 2, 3, 7, 30, 28, 50, 0, 3, 25],
    drug: [5, 0, 10, 20, 25, 4, 6, 5, 12, 17, 15, 28, 1, 5, 16],
  }],
];

function stageRows(): BottleneckStageRow[] {
  const out: BottleneckStageRow[] = [];
  for (const [k, t] of Object.entries(hospital) as [BottleneckMeasureKey, T][]) out.push({ dep_code: "", stage: k, target_min: TARGET[k], ...row(t) });
  for (const [code, , st] of deps) {
    for (const [k, t] of Object.entries(st) as [BottleneckMeasureKey, T][]) out.push({ dep_code: code, stage: k, target_min: TARGET[k], ...row(t) });
  }
  return out;
}

function hourRows(): BottleneckHourRow[] {
  const series: Record<BottleneckMeasureKey, { in: number[]; out: number[]; wip: number[]; p50: (number | null)[] }> = {
    screen: { in: [60, 110, 80, 45, 20], out: [20, 100, 95, 50, 22], wip: [40, 50, 35, 30, 18], p50: [45, 40, 30, 26, 22] },
    doctor: { in: [5, 30, 42, 44, 20], out: [0, 10, 25, 31, 14], wip: [5, 25, 40, 46, 46], p50: [null, 20, 35, 58, 70] },
    exam: { in: [0, 10, 25, 31, 14], out: [0, 10, 24, 30, 14], wip: [0, 0, 1, 2, 2], p50: [null, 4, 5, 4, 4] },
    post: { in: [0, 0, 0, 0, 0], out: [0, 0, 0, 0, 0], wip: [0, 4, 8, 10, 12], p50: [null, null, null, null, null] },
    lab: { in: [30, 60, 40, 26, 12], out: [5, 40, 50, 30, 12], wip: [25, 45, 35, 31, 21], p50: [30, 40, 50, 47, 45] },
    drug: { in: [0, 5, 18, 24, 12], out: [0, 2, 14, 22, 10], wip: [0, 3, 7, 9, 9], p50: [null, 12, 15, 17, 16] },
    total: { in: [60, 110, 80, 45, 20], out: [0, 5, 20, 25, 18], wip: [60, 160, 200, 130, 112], p50: [null, 95, 115, 125, 130] },
  };
  const out: BottleneckHourRow[] = [];
  for (const [k, s] of Object.entries(series) as [BottleneckMeasureKey, (typeof series)["screen"]][]) {
    [6, 7, 8, 9, 10].forEach((hour, i) => {
      const doneN = s.p50[i] === null ? 0 : s.out[i];
      out.push({
        stage: k,
        hour,
        in_n: s.in[i],
        out_n: s.out[i],
        wip_end: s.wip[i],
        done_n: doneN,
        done_sec: doneN * (s.p50[i] ?? 0) * 60,
        done_p50: s.p50[i],
        done_over: s.p50[i] !== null && s.p50[i]! > TARGET[k] ? Math.round(doneN * 0.6) : 0,
      });
    });
  }
  return out;
}

export function previewBottleneck(): OpdBottleneck {
  return buildBottleneck(
    { visit_date: DAY, now_at: new Date(NOW).toISOString(), computed_at: new Date(NOW).toISOString(), visits: 380, joined: 376 },
    stageRows(),
    hourRows(),
    new Map(deps.map(([c, n]) => [c, n])),
    false,
  );
}

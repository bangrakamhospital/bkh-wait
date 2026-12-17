import {
  BOTTLENECK_STAGES,
  type BottleneckLevel,
  type BottleneckStageKey,
  type OpdBottleneck,
} from "@/lib/opd/bottleneck-types";
import { fmtNum, type Tone } from "../../format";

/**
 * Heat colours of the bottleneck (2D tiles, table and the 3D hall use the
 * same): pressure = wait / target, green < 0.5, amber < 0.75, orange < 1,
 * red >= 1; no data = slate.
 */
export function pressureTone(p: number | null): Tone {
  if (p === null) return "slate";
  if (p >= 1) return "red";
  if (p >= 0.75) return "orange";
  if (p >= 0.5) return "amber";
  return "green";
}

/** Same Tailwind palette values as toneBar (500). */
export const TONE_HEX: Record<Tone, string> = {
  green: "#10b981",
  amber: "#f59e0b",
  orange: "#f97316",
  red: "#ef4444",
  slate: "#94a3b8",
  brand: "#1f9a8f",
};

export const LEVEL_TEXT: Record<BottleneckLevel, string> = {
  critical: "คอขวด",
  warn: "เฝ้าระวัง",
  ok: "ปกติ",
  idle: "ไม่มีผู้ป่วย",
  hidden: "ไม่แสดง",
};

export const LEVEL_TONE: Record<BottleneckLevel, Tone> = {
  critical: "red",
  warn: "orange",
  ok: "green",
  idle: "slate",
  hidden: "slate",
};

/** "85 นาที" / "-" */
export const minText = (n: number | null): string => (n === null ? "-" : `${fmtNum(Math.round(n))} นาที`);
/** "9:00" for an hour of the day */
export const hourText = (h: number): string => `${h}:00`;

/** One stage as the 3D hall draws it. */
export interface SceneStageHeat {
  key: BottleneckStageKey;
  label: string;
  wip: number;
  /** Over the target now. */
  over: number;
  p90: number | null;
  target: number;
  tone: Tone;
  level: BottleneckLevel;
}

/** A flow line between two points of the hall, n = people in the last hour. */
export interface SceneFlowEdge {
  from: "entry" | BottleneckStageKey;
  to: BottleneckStageKey | "exit";
  n: number;
  label: string;
}

export interface SceneHeat {
  /** The automatic finding (OpdBottleneck.finding): its pillar is marked. */
  finding: { stage: BottleneckStageKey; level: "critical" | "warn" } | null;
  stages: SceneStageHeat[];
  edges: SceneFlowEdge[];
  maxWip: number;
}

/** The figures the 3D hall needs (hospital only: public, never suppressed). */
export function sceneHeatOf(b: OpdBottleneck): SceneHeat {
  const h = b.hospital;
  const stages = BOTTLENECK_STAGES.map((d) => {
    const s = h[d.key];
    return {
      key: d.key,
      label: d.label,
      wip: s.wip ?? 0,
      over: s.wipOver ?? 0,
      p90: s.wipAgeP90,
      target: s.target,
      tone: pressureTone(s.verdict.pressure),
      level: s.verdict.level,
    };
  });
  const n = (v: number | null) => v ?? 0;
  const edges: SceneFlowEdge[] = [
    { from: "entry", to: "screen", n: n(h.screen.in1h), label: "มาใหม่" },
    { from: "screen", to: "doctor", n: n(h.doctor.in1h), label: "ซักประวัติเสร็จ" },
    { from: "doctor", to: "exam", n: n(h.exam.in1h), label: "เข้าห้องตรวจ" },
    { from: "doctor", to: "lab", n: n(h.lab.in1h), label: "สั่งแลป" },
    { from: "exam", to: "drug", n: n(h.drug.in1h), label: "ไปรับยา" },
    { from: "drug", to: "exit", n: n(h.drug.out1h), label: "รับยาแล้ว" },
  ];
  const finding = b.finding ? { stage: b.finding.stage, level: b.finding.level } : null;
  return { finding, stages, edges, maxWip: Math.max(1, ...stages.map((s) => s.wip)) };
}

import type { OpdFlowKey } from "./types";

/**
 * "คอขวดวันนี้" of /opd (public): where in the OPD path people wait now and
 * since when, from db/024 (written by the OPD worker every run,
 * scripts/lib/opd-bottleneck.mjs). Aggregates only: no HN / VN, no times of
 * single visits; department cells of 1-4 people are suppressed
 * (bottleneck-stats.ts). Definitions: docs/opd-history.md "คอขวดวันนี้".
 * Client-safe (no server-only import).
 */

/** Stages of the path, in path order (the worker's STAGES without "total"). */
export type BottleneckStageKey = "screen" | "doctor" | "exam" | "post" | "lab" | "drug";
/** Stages + the 120-min total (visit -> home). */
export type BottleneckMeasureKey = BottleneckStageKey | "total";

export interface BottleneckStageDef {
  key: BottleneckStageKey;
  /** Name of the point. */
  label: string;
  /** Flow bucket whose area of the 3D hall shows this stage (null: the exam rooms). */
  flowKey: OpdFlowKey | null;
  /** What "waiting" means here (start -> end, the province's names where it is their formula). */
  definition: string;
  /** The completed value has a province formula (else: our own measure). */
  province: boolean;
  /** Has completed values / out events (post has only who is there now). */
  hasDone: boolean;
}

export const BOTTLENECK_STAGES: readonly BottleneckStageDef[] = [
  {
    key: "screen",
    label: "รอซักประวัติ",
    flowKey: "screening",
    definition: "ลงทะเบียน (new_visit) → เริ่มซักประวัติ (begin_screen) ตามสูตร waitforscreen ของจังหวัด",
    province: true,
    hasDone: true,
  },
  {
    key: "doctor",
    label: "รอพบแพทย์",
    flowKey: "doctor",
    definition: "ซักประวัติเสร็จ (end_screen) → แพทย์เริ่มตรวจ (begin_doctor) ตามสูตร waitfordoctor ของจังหวัด",
    province: true,
    hasDone: true,
  },
  {
    key: "exam",
    label: "ห้องตรวจ",
    flowKey: null,
    definition: "แพทย์เริ่มตรวจ → ปิดการตรวจ (เวลาในห้องตรวจ timetodoctor ของจังหวัด) คนที่อยู่ตอนนี้ = เปิดตรวจแล้วยังไม่ปิด",
    province: true,
    hasDone: true,
  },
  {
    key: "post",
    label: "หลังพบแพทย์ รอขั้นตอนต่อ",
    flowKey: "after_doctor",
    definition: "แพทย์ตรวจเสร็จแล้วยังอยู่ที่ห้องตรวจ/จุดซักประวัติ เช่น รอผล นัดหมาย เอกสาร (HOSxP ไม่มีเวลาออกจากจุดนี้ จึงมีเฉพาะคนที่อยู่ตอนนี้)",
    province: false,
    hasDone: false,
  },
  {
    key: "lab",
    label: "แลป",
    flowKey: "lab",
    definition: "สั่งแลป (in-house) → รายงานผลยืนยันครบ คนที่อยู่ตอนนี้ = มีแลปค้างผลและยังอยู่ในโรงพยาบาล (ไม่ใช่ขั้นตอนของจังหวัด, เอกซเรย์ไม่มีเวลาผลใน HOSxP)",
    province: false,
    hasDone: true,
  },
  {
    key: "drug",
    label: "รอรับยา",
    flowKey: "pharmacy",
    definition: "ปิดการตรวจ (end_doctor) → จ่ายยาเสร็จ (rx_finish) ตามสูตร waitfordrug ของจังหวัด เฉพาะผู้ที่ได้รับยาและปิด visit แล้ว",
    province: true,
    hasDone: true,
  },
];

export const TOTAL_DEF = {
  key: "total" as const,
  label: "เวลารวม (มา → กลับบ้าน)",
  definition: "ลงทะเบียน → จ่ายยาเสร็จ (total_alltime ของจังหวัด, visit ที่ปิดแล้ว) คนที่อยู่ตอนนี้ = ยังอยู่ในโรงพยาบาล",
};

export const BOTTLENECK_STAGE_KEYS: readonly BottleneckStageKey[] = BOTTLENECK_STAGES.map((s) => s.key);
/**
 * The exam-room stage is kept in the data but never shown or picked as the
 * finding: HOSxP stamps the start and the end of the exam a minute or two
 * apart, so the people "in" the room are almost always 0.
 */
export const HIDDEN_STAGE: BottleneckStageKey = "exam";
export const SHOWN_STAGES: readonly BottleneckStageDef[] = BOTTLENECK_STAGES.filter((s) => s.key !== HIDDEN_STAGE);
export const SHOWN_STAGE_KEYS: readonly BottleneckStageKey[] = SHOWN_STAGES.map((s) => s.key);
export const stageDef = (k: BottleneckStageKey): BottleneckStageDef => BOTTLENECK_STAGES.find((s) => s.key === k)!;
export const measureLabel = (k: BottleneckMeasureKey): string => (k === "total" ? TOTAL_DEF.label : stageDef(k).label);

/** Older than this, the section says it was not updated (the worker runs every 5 min). */
export const BOTTLENECK_STALE_MS = 30 * 60 * 1000;

/**
 * critical = คอขวด, warn = เฝ้าระวัง, ok = ปกติ, idle = ไม่มีคน, hidden =
 * department cell suppressed (no verdict either: it would tell about 1-4 people).
 */
export type BottleneckLevel = "critical" | "warn" | "ok" | "idle" | "hidden";

/** Published figures of one stage and scope; null = suppressed or not applicable. */
export interface StageFigures {
  /** Target of the stage in minutes (db/024 target_min; total = 120). */
  target: number;
  /** People in the stage now, and of them those over the target. */
  wip: number | null;
  wipOver: number | null;
  /** Minutes in the stage so far of the people in it now. */
  wipAgeP50: number | null;
  wipAgeP90: number | null;
  wipAgeMax: number | null;
  /** People in the stage 60 min ago (rebuilt from the times). */
  wip1hAgo: number | null;
  /** Entered / left in the last 60 min. */
  in1h: number | null;
  out1h: number | null;
  /** Completed values of today: count, average, median, P90 (minutes), over the target. */
  doneN: number | null;
  doneAvg: number | null;
  doneP50: number | null;
  doneP90: number | null;
  doneOver: number | null;
  /** Completed in the last 60 min, and their median. */
  done1hN: number | null;
  done1hP50: number | null;
  /** Some figure of the cell is hidden (1-4 people). */
  suppressed: boolean;
}

export interface StageVerdict {
  level: BottleneckLevel;
  /** max(P90 of who waits now, median of the last hour or day) / target; null = not enough data. */
  pressure: number | null;
  /** The queue grows: more now than 60 min ago (>= 3 and >= 20 %) or 3+ more in than out in the last hour. */
  growing: boolean;
}

export type StageResult = StageFigures & { verdict: StageVerdict };

/** One hour of a stage (hospital): in / out, who was in it at the end of the hour, completed values. */
export interface BottleneckHour {
  hour: number;
  inN: number;
  outN: number;
  wipEnd: number;
  doneN: number;
  doneAvg: number | null;
  doneP50: number | null;
  doneOver: number;
}

export interface BottleneckDepartment {
  code: string;
  name: string;
  stages: Partial<Record<BottleneckMeasureKey, StageResult>>;
  /** The stage with the highest visible pressure (not total), null if none. */
  worst: BottleneckStageKey | null;
  worstPressure: number | null;
}

export interface OpdBottleneck {
  /** YYYY-MM-DD (Asia/Bangkok). */
  date: string;
  /** HOSxP's clock of the run (ISO): "now" of every age and of the last hour. */
  nowAt: string;
  /** When the worker wrote it (ISO). */
  computedAt: string;
  stale: boolean;
  /** Visits of the board read by the run, of them with a standard-query row. */
  visits: number;
  joined: number;
  hospital: Record<BottleneckMeasureKey, StageResult>;
  /**
   * The automatic finding: the critical stage with the highest pressure, else
   * the warn one (level warn = เฝ้าระวัง); null when every stage is ok / idle.
   * since = the first hour of the latest run of jammed hours (null: not jammed by the hourly rule).
   */
  finding: { stage: BottleneckStageKey; level: "critical" | "warn"; since: number | null } | null;
  /** Average of each step as a share (%) of the average total of closed visits; null without data. */
  share: Partial<Record<"screen" | "doctor" | "exam" | "drug", number | null>>;
  hourly: Record<BottleneckMeasureKey, BottleneckHour[]>;
  /** Departments (ovst.main_dep) by their worst stage, highest pressure first. */
  departments: BottleneckDepartment[];
}

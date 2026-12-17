import { HISTORY_MIN_N } from "./history-types";
import {
  BOTTLENECK_STAGE_KEYS,
  SHOWN_STAGE_KEYS,
  type BottleneckDepartment,
  type BottleneckHour,
  type BottleneckMeasureKey,
  type BottleneckStageKey,
  type OpdBottleneck,
  type StageFigures,
  type StageResult,
  type StageVerdict,
} from "./bottleneck-types";

/**
 * Verdicts, the automatic finding and small-cell suppression of the
 * bottleneck of today (pure, client-safe; inputs = rows of db/024).
 * Rules: docs/opd-history.md "คอขวดวันนี้".
 */

/** A row of opd_bottleneck_stage (numbers already parsed). */
export interface BottleneckStageRow {
  dep_code: string;
  stage: BottleneckMeasureKey;
  target_min: number;
  wip: number;
  wip_over: number;
  wip_age_p50: number | null;
  wip_age_p90: number | null;
  wip_age_max: number | null;
  wip_1h_ago: number;
  in_1h: number;
  out_1h: number;
  done_n: number;
  done_sec: number;
  done_neg: number;
  done_p50: number | null;
  done_p90: number | null;
  done_over: number;
  done_1h_n: number;
  done_1h_p50: number | null;
}

/** A row of opd_bottleneck_hourly. */
export interface BottleneckHourRow {
  stage: BottleneckMeasureKey;
  hour: number;
  in_n: number;
  out_n: number;
  wip_end: number;
  done_n: number;
  done_sec: number;
  done_p50: number | null;
  done_over: number;
}

/** At least this many people in a stage before it can be called a bottleneck. */
export const BOTTLENECK_MIN_WIP = 5;
/** The live age (P90) counts from this many people in the stage. */
const LIVE_MIN = 3;
/** Completed values of the last hour count from this many, else those of the day from HISTORY_MIN_N. */
const RECENT_MIN = 3;
const WARN_PRESSURE = 0.75;

const avgMin = (sec: number, n: number): number | null => (n > 0 ? Math.round((sec / n / 60) * 10) / 10 : null);

/** Raw figures of a row (no suppression). */
export function figuresOf(r: BottleneckStageRow): StageFigures {
  return {
    target: r.target_min,
    wip: r.wip,
    wipOver: r.wip_over,
    wipAgeP50: r.wip_age_p50,
    wipAgeP90: r.wip_age_p90,
    wipAgeMax: r.wip_age_max,
    wip1hAgo: r.wip_1h_ago,
    in1h: r.in_1h,
    out1h: r.out_1h,
    doneN: r.done_n,
    doneAvg: avgMin(r.done_sec, r.done_n),
    doneP50: r.done_p50,
    doneP90: r.done_p90,
    doneOver: r.done_over,
    done1hN: r.done_1h_n,
    done1hP50: r.done_1h_p50,
    suppressed: false,
  };
}

const emptyFigures = (target: number): StageFigures => ({
  target,
  wip: 0,
  wipOver: 0,
  wipAgeP50: null,
  wipAgeP90: null,
  wipAgeMax: null,
  wip1hAgo: 0,
  in1h: 0,
  out1h: 0,
  doneN: 0,
  doneAvg: null,
  doneP50: null,
  doneP90: null,
  doneOver: 0,
  done1hN: 0,
  done1hP50: null,
  suppressed: false,
});

/**
 * pressure = max(P90 of the ages of who is in the stage now (from LIVE_MIN
 * people), median of the values completed in the last hour (from RECENT_MIN),
 * else of the day (from HISTORY_MIN_N)) / target.
 */
export function pressureOf(f: StageFigures): number | null {
  const parts: number[] = [];
  if (f.wip !== null && f.wip >= LIVE_MIN && f.wipAgeP90 !== null) parts.push(f.wipAgeP90 / f.target);
  if (f.done1hN !== null && f.done1hN >= RECENT_MIN && f.done1hP50 !== null) parts.push(f.done1hP50 / f.target);
  else if (f.doneN !== null && f.doneN >= HISTORY_MIN_N && f.doneP50 !== null) parts.push(f.doneP50 / f.target);
  return parts.length ? Math.max(...parts) : null;
}

/** The queue grows: WIP up by >= 3 and >= 20 % in an hour, or 3+ more entered than left in the last hour. */
export function growingOf(f: StageFigures): boolean {
  if (f.wip === null || f.wip1hAgo === null) return false;
  const up = f.wip - f.wip1hAgo;
  const byWip = up >= 3 && up >= Math.ceil(f.wip1hAgo * 0.2);
  const byFlow = f.in1h !== null && f.out1h !== null && f.in1h - f.out1h >= 3;
  return byWip || byFlow;
}

/**
 * critical: pressure >= 1, at least BOTTLENECK_MIN_WIP people in it, and it
 * grows or half of them are over the target; warn: pressure >= 0.75, or it
 * grows with at least BOTTLENECK_MIN_WIP people; idle: nobody now and no
 * completed value; hidden: a suppressed cell.
 */
export function verdictOf(f: StageFigures): StageVerdict {
  if (f.suppressed) return { level: "hidden", pressure: null, growing: false };
  const pressure = pressureOf(f);
  const growing = growingOf(f);
  const wip = f.wip ?? 0;
  if (wip === 0 && !f.doneN) return { level: "idle", pressure, growing };
  const overHalf = f.wipOver !== null && f.wipOver * 2 >= wip;
  if (pressure !== null && pressure >= 1 && wip >= BOTTLENECK_MIN_WIP && (growing || overHalf)) {
    return { level: "critical", pressure, growing };
  }
  if ((pressure !== null && pressure >= WARN_PRESSURE) || (growing && wip >= BOTTLENECK_MIN_WIP)) {
    return { level: "warn", pressure, growing };
  }
  return { level: "ok", pressure, growing };
}

/** The finding of a scope: the critical stage with the highest pressure, else the warn one. */
export function pickFinding(stages: Partial<Record<BottleneckMeasureKey, StageResult>>): { stage: BottleneckStageKey; level: "critical" | "warn" } | null {
  let best: { stage: BottleneckStageKey; level: "critical" | "warn"; p: number } | null = null;
  const rank = (l: "critical" | "warn") => (l === "critical" ? 2 : 1);
  for (const k of SHOWN_STAGE_KEYS) {
    const v = stages[k]?.verdict;
    if (!v || (v.level !== "critical" && v.level !== "warn")) continue;
    const p = v.pressure ?? 0;
    if (!best || rank(v.level) > rank(best.level) || (rank(v.level) === rank(best.level) && p > best.p)) {
      best = { stage: k, level: v.level, p };
    }
  }
  return best ? { stage: best.stage, level: best.level } : null;
}

/**
 * Since which hour the stage is jammed: walking back from the last hour, an
 * hour is jammed when at least BOTTLENECK_MIN_WIP people were in it at its
 * end and more entered than left, or the median of its completed values was
 * >= 75 % of the target. -> the first hour of that run, null when the last
 * hour is not jammed.
 */
export function jamSince(hours: readonly BottleneckHour[], target: number): number | null {
  const sorted = [...hours].sort((a, b) => a.hour - b.hour);
  let since: number | null = null;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const h = sorted[i];
    const jammed = h.wipEnd >= BOTTLENECK_MIN_WIP && (h.inN > h.outN || (h.doneP50 !== null && h.doneP50 >= target * WARN_PRESSURE));
    if (!jammed) break;
    // hours without a row in between count as not jammed
    if (since !== null && since - h.hour > 1) break;
    since = h.hour;
  }
  return since;
}

const small = (n: number | null): boolean => n !== null && n > 0 && n < HISTORY_MIN_N;

type Part = "live" | "done" | "flow";
const PART_COUNT: Record<Part, (f: StageFigures) => number> = {
  live: (f) => f.wip ?? 0,
  done: (f) => f.doneN ?? 0,
  flow: (f) => Math.min(...[f.in1h ?? 0, f.out1h ?? 0].filter((x) => x > 0), Infinity),
};

function hidePart(f: StageFigures, part: Part): void {
  f.suppressed = true;
  if (part === "live") Object.assign(f, { wip: null, wipOver: null, wipAgeP50: null, wipAgeP90: null, wipAgeMax: null, wip1hAgo: null });
  else if (part === "done") Object.assign(f, { doneN: null, doneAvg: null, doneP50: null, doneP90: null, doneOver: null, done1hN: null, done1hP50: null });
  else Object.assign(f, { in1h: null, out1h: null, wip1hAgo: null });
}

/**
 * Suppression of the department cells of ONE stage (the hospital row is
 * public as the flow tiles and never hidden):
 *   live (who is there now, their ages, the WIP 60 min ago) hidden with 1-4
 *   people; done (completed values) with 1-4 values; flow (in / out of the
 *   last hour) when either is 1-4.
 *   Secondary: when exactly one department's part is hidden, the smallest
 *   other non-empty one is hidden too (else hospital minus the others gives it).
 * Mutates the figures.
 */
export function suppressStage(cells: StageFigures[]): void {
  for (const part of ["live", "done", "flow"] as const) {
    const n = cells.map((f) => PART_COUNT[part](f));
    const hidden = cells.map((f, i) => (part === "flow" ? Number.isFinite(n[i]) && small(n[i]) : small(n[i])));
    if (hidden.filter(Boolean).length === 1) {
      let partner = -1;
      cells.forEach((_, i) => {
        const v = n[i];
        if (hidden[i] || !Number.isFinite(v) || v <= 0) return;
        if (partner < 0 || v < n[partner]) partner = i;
      });
      if (partner >= 0) hidden[partner] = true;
    }
    cells.forEach((f, i) => {
      if (hidden[i]) hidePart(f, part);
    });
  }
}

const withVerdict = (f: StageFigures): StageResult => ({ ...f, verdict: verdictOf(f) });

const hourOf = (r: BottleneckHourRow): BottleneckHour => ({
  hour: r.hour,
  inN: r.in_n,
  outN: r.out_n,
  wipEnd: r.wip_end,
  doneN: r.done_n,
  doneAvg: avgMin(r.done_sec, r.done_n),
  doneP50: r.done_p50,
  doneOver: r.done_over,
});

const MEASURES: readonly BottleneckMeasureKey[] = [...BOTTLENECK_STAGE_KEYS, "total"];
/** Target per measure when a scope has no row (the worker's STAGE_TARGET_MIN). */
const DEFAULT_TARGET: Record<BottleneckMeasureKey, number> = { screen: 60, doctor: 60, exam: 30, post: 60, lab: 60, drug: 30, total: 120 };

/**
 * Builds the published bottleneck from the rows of db/024.
 * day: opd_bottleneck_day; names: dep_code -> name (opd_std_department).
 */
export function buildBottleneck(
  day: { visit_date: string; now_at: string; computed_at: string; visits: number; joined: number },
  stageRows: readonly BottleneckStageRow[],
  hourRows: readonly BottleneckHourRow[],
  names: ReadonlyMap<string, string>,
  stale: boolean,
): OpdBottleneck {
  const targetOf = new Map<BottleneckMeasureKey, number>();
  for (const r of stageRows) targetOf.set(r.stage, r.target_min);
  const target = (k: BottleneckMeasureKey) => targetOf.get(k) ?? DEFAULT_TARGET[k];

  const hospitalRows = new Map(stageRows.filter((r) => r.dep_code === "").map((r) => [r.stage, r]));
  const hospital = Object.fromEntries(
    MEASURES.map((k) => {
      const r = hospitalRows.get(k);
      return [k, withVerdict(r ? figuresOf(r) : emptyFigures(target(k)))];
    }),
  ) as Record<BottleneckMeasureKey, StageResult>;

  const hourly = Object.fromEntries(
    MEASURES.map((k) => [k, hourRows.filter((r) => r.stage === k).map(hourOf).sort((a, b) => a.hour - b.hour)]),
  ) as Record<BottleneckMeasureKey, BottleneckHour[]>;

  const found = pickFinding(hospital);
  const finding = found ? { ...found, since: jamSince(hourly[found.stage], target(found.stage)) } : null;

  const totalAvg = hospital.total.doneAvg;
  const share = Object.fromEntries(
    (["screen", "doctor", "exam", "drug"] as const).map((k) => {
      const a = hospital[k].doneAvg;
      return [k, totalAvg && totalAvg > 0 && a !== null ? Math.round((Math.max(a, 0) / totalAvg) * 1000) / 10 : null];
    }),
  );

  // departments: suppress per stage across departments, then verdicts
  const depCodes = [...new Set(stageRows.filter((r) => r.dep_code !== "").map((r) => r.dep_code))].sort();
  const cells = new Map<string, Partial<Record<BottleneckMeasureKey, StageFigures>>>();
  for (const c of depCodes) cells.set(c, {});
  for (const r of stageRows) if (r.dep_code !== "") cells.get(r.dep_code)![r.stage] = figuresOf(r);
  for (const k of MEASURES) {
    suppressStage(depCodes.map((c) => cells.get(c)![k]).filter((f): f is StageFigures => f !== undefined));
  }
  const departments: BottleneckDepartment[] = depCodes
    .map((code) => {
      const fig = cells.get(code)!;
      const stages: BottleneckDepartment["stages"] = {};
      for (const k of MEASURES) if (fig[k]) stages[k] = withVerdict(fig[k]!);
      let worst: BottleneckStageKey | null = null;
      let worstPressure: number | null = null;
      for (const k of SHOWN_STAGE_KEYS) {
        const p = stages[k]?.verdict.pressure ?? null;
        if (p !== null && (worstPressure === null || p > worstPressure)) {
          worst = k;
          worstPressure = p;
        }
      }
      return { code, name: names.get(code) ?? `แผนก ${code}`, stages, worst, worstPressure };
    })
    // departments with nothing to show (every cell hidden or empty) are left out
    .filter((d) => Object.values(d.stages).some((s) => s && ((s.wip ?? 0) > 0 || (s.doneN ?? 0) > 0)))
    .sort((a, b) => (b.worstPressure ?? -1) - (a.worstPressure ?? -1) || a.code.localeCompare(b.code));

  return {
    date: day.visit_date,
    nowAt: day.now_at,
    computedAt: day.computed_at,
    stale,
    visits: day.visits,
    joined: day.joined,
    hospital,
    finding,
    share,
    hourly,
    departments,
  };
}

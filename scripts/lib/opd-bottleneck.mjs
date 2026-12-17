// Bottleneck of today ("คอขวดวันนี้" of /opd, db/024), computed by the OPD
// worker (scripts/sync-opd.mjs) in every run from what the run has ALREADY
// read: today's visits of the board (fetchVisits, hosxp-opd.mjs) and today's
// rows of the province's standard query (fetchStdVisits, hosxp-opd-std.mjs).
// It reads nothing from HOSxP itself. Pure: no I/O.
//
// The two reads are joined in memory by vn (the join key of both, never
// output). A visit of the board without a standard row (it arrived between
// the two reads) has its live figures but no standard times.
//
// Visits: the board's (isCounted: not ER, not off-site) with a registration
// time. Where a visit is NOW = its flow bucket (flowClassifier, the same rule
// as the flow tiles). Times are seconds of the day (Asia/Bangkok), as the
// province's TIME_TO_SEC; now = HOSxP's clock.
//
// Stages (STAGES), each with an "in" and an "out" time per visit, a
// completed value, and who is in it now (WIP):
//   screen  รอซักประวัติ   in new_visit (std nv), out begin_screen (bs),
//                           value = the province's waitforscreen (bs - nv);
//                           WIP = bucket 'screening', age = now - nv
//   doctor  รอพบแพทย์      in end_screen (es), out begin_doctor (bd),
//                           value = waitfordoctor (bd - es); WIP = bucket
//                           'doctor', age = now - es (no es yet: the board's
//                           screen time, else nv)
//   exam    ห้องตรวจ        in bd, out end_doctor (ed), value = the
//                           province's timetodoctor (ed - bd); WIP = bucket
//                           'after_doctor' with bd and no ed (in the room)
//   post    พบแพทย์แล้ว รอขั้นตอนต่อ  WIP only (no out time exists in
//                           HOSxP): bucket 'after_doctor' with ed, age =
//                           now - ed
//   lab     แลป             in the earliest in-house order, out the last
//                           confirmed report while none is pending (header
//                           "Lab pending" / "Lab and X-ray turnaround" of
//                           hosxp-opd.mjs), value = report - order; WIP =
//                           a pending lab order and the visit still in the
//                           hospital (not done / admit / other), age = now -
//                           the earliest pending order. Not a province step.
//   drug    รอรับยา         in ed of a visit with a drug item (the board's
//                           hasRx, or the province's drug of a closed visit),
//                           out rx_finish of a closed visit with a drug,
//                           value = waitfordrug (rx - ed) of those only (the
//                           province's average also counts 0 for visits
//                           without a drug); WIP = bucket 'pharmacy' with a
//                           drug item and no drugs handed over yet (type 4)
//   total   เวลารวม         in nv, out nv + total_alltime of a closed visit,
//                           value = total_alltime (closed visits, as
//                           "ค่าเฉลี่ยวันนี้"); WIP = in the hospital now
//                           (screening .. pharmacy buckets), age = now - nv.
//                           Not a stage of its own: the 120-min target.
// A visit counts as having ENTERED a stage when it has the "in" time and
// either the "out" time or is in the stage's WIP now (so visits that skip a
// stage, e.g. lab-only visits and screening, are not in it). in / out per
// hour and the WIP at any time T (entered, in <= T, and out > T or still in
// it) all use these same visits, so WIP(now) = WIP of the live buckets.
//
// Per stage and scope (hospital '' and each main_dep, the province's
// department), STAGE_FIELDS:
//   wip, wip_over (age > target), wip_age_p50 / p90 / max (whole minutes),
//   wip_1h_ago (the WIP at now - 60 min, rebuilt as above), in_1h / out_1h
//   (events in the last 60 min), done_n / done_sec / done_neg (completed
//   values today: count, sum of seconds, negative ones, all kept as the
//   province does), done_p50 / done_p90 (minutes, 0.1), done_over (value >
//   target), done_1h_n / done_1h_p50 (values whose out time is in the last
//   60 min).
// Per stage and hour (hospital only): in_n, out_n, wip_end (WIP at the end
// of the hour, or now for the current hour), done_n / done_sec / done_p50 /
// done_over of the values whose out time is in the hour.
//
// Targets (STAGE_TARGET_MIN, minutes; stored with every row so the web app
// uses the same ones): assumptions of this module, not a hospital rule,
// except total = 120 (visit -> home). Change them here only.

import { isCounted } from "./hosxp-opd.mjs";

export const STAGES = ["screen", "doctor", "exam", "post", "lab", "drug", "total"];
export const STAGE_TARGET_MIN = { screen: 60, doctor: 60, exam: 30, post: 60, lab: 60, drug: 30, total: 120 };
/** Buckets in the hospital now (not done, admitted, ER, off-site or "other"). */
const PRESENT = new Set(["screening", "doctor", "after_doctor", "lab", "services", "pharmacy"]);
const DEP_OK = /^[0-9A-Za-z]{1,3}$/;
const DAY = 86_400;

/** epoch ms -> seconds of the day in Asia/Bangkok (null stays null). */
export const secOfDay = (ms) => (ms === null || ms === undefined ? null : Math.floor((ms / 1000 + 7 * 3600) % DAY));

const round1 = (x) => Math.round(x * 10) / 10;
/** Nearest-rank percentile of a sorted array, null when empty. */
function pct(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

function emptyStage() {
  return { wip: 0, ages: [], wip1hAgo: 0, in1h: 0, out1h: 0, done: [], doneSec: 0, doneNeg: 0, done1h: [] };
}
function emptyHour() {
  return { in: 0, out: 0, wipEnd: 0, done: [], doneSec: 0 };
}

/**
 * One visit -> its stages: { stage: { in, out, value (seconds or null), wip (bool), age (minutes or null) } }.
 * v: a fetchVisits row; s: its stdVisit row or null; b: its flow bucket; now: seconds of the day.
 */
export function visitStages(v, s, b, now) {
  const t = s?.times ?? {};
  const nv = t.nv ?? secOfDay(v.regMs);
  const present = PRESENT.has(b);
  const closed = Boolean(s?.closed);
  const ageOf = (from) => (from === null ? null : Math.max(0, Math.round((now - from) / 60)));
  const out = {};

  out.screen = { in: nv, out: t.bs ?? null, value: s ? s.screen : null, wip: b === "screening" };
  out.screen.age = out.screen.wip ? ageOf(nv) : null;

  const docIn = t.es ?? (b === "doctor" ? (secOfDay(v.scrMs) ?? nv) : null);
  out.doctor = { in: docIn, out: t.bd ?? null, value: s ? s.doctor : null, wip: b === "doctor" };
  out.doctor.age = out.doctor.wip ? ageOf(docIn) : null;

  const inRoom = b === "after_doctor" && t.bd !== undefined && t.bd !== null && (t.ed === null || t.ed === undefined);
  out.exam = { in: t.bd ?? null, out: t.ed ?? null, value: s ? s.doctorTime : null, wip: inRoom };
  out.exam.age = inRoom ? ageOf(t.bd) : null;

  const postIn = t.ed ?? secOfDay(v.docEndMs ?? v.docMs);
  const post = b === "after_doctor" && !inRoom;
  out.post = { in: post ? postIn : null, out: null, value: null, wip: post };
  out.post.age = post ? ageOf(postIn ?? nv) : null;

  const labIn = secOfDay(v.labOrderMs);
  const labWip = Boolean(v.labPending) && present;
  out.lab = {
    in: labIn,
    out: v.labPending ? null : secOfDay(v.labReportMs),
    value: null,
    wip: labWip,
    age: labWip ? ageOf(secOfDay(v.labPendingSinceMs ?? v.labOrderMs) ?? nv) : null,
  };
  if (labIn !== null && out.lab.out !== null) out.lab.value = out.lab.out - labIn;

  const drugItem = Boolean(v.hasRx) || Boolean(s?.hasDrug);
  const drugIn = drugItem ? (t.ed ?? secOfDay(v.docEndMs ?? v.docMs)) : null;
  const drugWip = b === "pharmacy" && Boolean(v.hasRx) && v.rxMs === null;
  const drugDone = Boolean(s?.hasDrug) && closed;
  out.drug = {
    in: drugIn ?? (drugWip ? nv : null),
    out: drugDone ? (t.rx ?? null) : null,
    value: drugDone ? s.drug : null,
    wip: drugWip,
  };
  out.drug.age = drugWip ? ageOf(out.drug.in) : null;

  const totalDone = closed && s.total !== null;
  out.total = { in: nv, out: totalDone ? nv + s.total : null, value: totalDone ? s.total : null, wip: present };
  out.total.age = present ? ageOf(nv) : null;
  return out;
}

/** The visit takes part in the stage: it has the "in" time and either left it or is in it now. */
const entered = (x) => x.in !== null && x.in !== undefined && (x.out !== null || x.wip);
/** In the stage at time T (seconds of the day). */
const inAt = (x, T) => entered(x) && x.in <= T && (x.out !== null ? x.out > T : true);

/**
 * visits: fetchVisits rows of today; stdVisits: fetchStdVisits rows of
 * today (raw, NOT stdVisitToday); bucketOf: flowClassifier(...); nowMs:
 * HOSxP now. -> { visits, joined, scopes: Map(scope -> Map(stage -> row)), hourly: [{ stage, hour, ... }] }
 */
export function aggregateBottleneck(visits, stdVisits, bucketOf, nowMs) {
  const std = new Map();
  for (const s of stdVisits) if (s.vn) std.set(s.vn, s);
  const now = secOfDay(nowMs);
  const hourNow = Math.floor(now / 3600);
  const hourAgo = now - 3600;
  const scopes = new Map();
  const scope = (key) => {
    let m = scopes.get(key);
    if (!m) {
      m = new Map(STAGES.map((st) => [st, emptyStage()]));
      scopes.set(key, m);
    }
    return m;
  };
  const hours = new Map(STAGES.map((st) => [st, Array.from({ length: 24 }, emptyHour)]));
  const entries = new Map(STAGES.map((st) => [st, []]));
  let counted = 0;
  let joined = 0;

  for (const v of visits) {
    if (!isCounted(v) || v.regMs === null) continue;
    counted += 1;
    const s = std.get(v.vn) ?? null;
    if (s) joined += 1;
    const stages = visitStages(v, s, bucketOf(v), now);
    const keys = DEP_OK.test(v.mainDep ?? "") ? ["", v.mainDep] : [""];
    for (const st of STAGES) {
      const x = stages[st];
      if (!entered(x) && x.value === null) continue;
      for (const k of keys) {
        const a = scope(k).get(st);
        if (x.wip) {
          a.wip += 1;
          if (x.age !== null) a.ages.push(x.age);
        }
        if (entered(x)) {
          if (inAt(x, hourAgo)) a.wip1hAgo += 1;
          if (x.in > hourAgo && x.in <= now) a.in1h += 1;
          if (x.out !== null && x.out > hourAgo && x.out <= now) a.out1h += 1;
        }
        if (x.value !== null) {
          a.done.push(x.value);
          a.doneSec += x.value;
          if (x.value < 0) a.doneNeg += 1;
          if (x.out !== null && x.out > hourAgo && x.out <= now) a.done1h.push(x.value);
        }
      }
      // hospital per hour
      const hs = hours.get(st);
      if (entered(x)) {
        entries.get(st).push(x);
        const hi = Math.floor(x.in / 3600);
        if (hi >= 0 && hi <= hourNow) hs[hi].in += 1;
        if (x.out !== null) {
          const ho = Math.floor(x.out / 3600);
          if (ho >= 0 && ho <= hourNow) hs[ho].out += 1;
        }
      }
      if (x.value !== null && x.out !== null) {
        const ho = Math.floor(x.out / 3600);
        if (ho >= 0 && ho <= hourNow) {
          hs[ho].done.push(x.value);
          hs[ho].doneSec += x.value;
        }
      }
    }
  }

  for (const st of STAGES) {
    const hs = hours.get(st);
    const list = entries.get(st);
    for (let h = 0; h <= hourNow; h++) {
      const T = Math.min((h + 1) * 3600 - 1, now);
      hs[h].wipEnd = list.reduce((n, x) => n + (inAt(x, T) ? 1 : 0), 0);
    }
  }

  const rows = [];
  for (const [key, m] of scopes) {
    for (const st of STAGES) {
      const a = m.get(st);
      const target = STAGE_TARGET_MIN[st];
      const ages = [...a.ages].sort((x, y) => x - y);
      const done = a.done.map((x) => x / 60).sort((x, y) => x - y);
      const done1h = a.done1h.map((x) => x / 60).sort((x, y) => x - y);
      if (a.wip === 0 && done.length === 0 && a.in1h === 0 && a.out1h === 0 && a.wip1hAgo === 0) continue;
      rows.push({
        scope: key,
        stage: st,
        target,
        wip: a.wip,
        wipOver: ages.filter((x) => x > target).length,
        wipAgeP50: pct(ages, 0.5),
        wipAgeP90: pct(ages, 0.9),
        wipAgeMax: ages.length ? ages[ages.length - 1] : null,
        wip1hAgo: a.wip1hAgo,
        in1h: a.in1h,
        out1h: a.out1h,
        doneN: done.length,
        doneSec: a.doneSec,
        doneNeg: a.doneNeg,
        doneP50: done.length ? round1(pct(done, 0.5)) : null,
        doneP90: done.length ? round1(pct(done, 0.9)) : null,
        doneOver: done.filter((x) => x > target).length,
        done1hN: done1h.length,
        done1hP50: done1h.length ? round1(pct(done1h, 0.5)) : null,
      });
    }
  }
  rows.sort((a, b) => a.scope.localeCompare(b.scope) || STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage));

  const hourly = [];
  for (const st of STAGES) {
    const target = STAGE_TARGET_MIN[st];
    hours.get(st).forEach((x, hour) => {
      if (hour > hourNow || (x.in === 0 && x.out === 0 && x.wipEnd === 0 && x.done.length === 0)) return;
      const done = x.done.map((d) => d / 60).sort((p, q) => p - q);
      hourly.push({
        stage: st,
        hour,
        inN: x.in,
        outN: x.out,
        wipEnd: x.wipEnd,
        doneN: done.length,
        doneSec: x.doneSec,
        doneP50: done.length ? round1(pct(done, 0.5)) : null,
        doneOver: done.filter((d) => d > target).length,
      });
    });
  }
  return { visits: counted, joined, rows, hourly };
}

/** Hospital totals for log lines and the dry run (no department figures). */
export function bottleneckText(agg) {
  const h = agg.rows.filter((r) => r.scope === "");
  return (
    `bottleneck visits=${agg.visits} joined=${agg.joined} ` +
    h.map((r) => `${r.stage} wip=${r.wip} p90=${r.wipAgeP90 ?? "-"} in1h=${r.in1h} out1h=${r.out1h} done=${r.doneN} p50=${r.doneP50 ?? "-"}`).join(" ")
  );
}

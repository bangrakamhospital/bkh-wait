"use client";

import { useState, useSyncExternalStore } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import { SHOWN_STAGES, TOTAL_DEF, stageDef, type BottleneckMeasureKey, type OpdBottleneck as Bottleneck } from "@/lib/opd/bottleneck-types";
import type { ClinicWait, OpdFlow } from "@/lib/opd/types";
import { fmtDateTime, fmtNum } from "../../format";
import { Badge, Card, Chip, EmptyState, toneBadge } from "../../ui";
import { OpdSceneLoader } from "../OpdSceneLoader";
import { BottleneckDialog } from "./BottleneckDialog";
import { DepartmentTable, StageTable, deltaText } from "./BottleneckTables";
import { LEVEL_TEXT, LEVEL_TONE, TONE_HEX, hourText, minText, pressureTone, sceneHeatOf } from "./heat";

type View = "3d" | "table";
const VIEW_KEY = "bkh-wait.opdBottleneckView";
const viewListeners = new Set<() => void>();
const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === "table" ? "table" : "3d";
  } catch {
    return "3d";
  }
};
const writeView = (v: View) => {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    // private mode: the choice lasts until reload
  }
  viewListeners.forEach((l) => l());
};

/** Why a stage is the finding, in plain words (hospital figures, public). */
function reasonsOf(b: Bottleneck, k: Exclude<BottleneckMeasureKey, "total">): string[] {
  const s = b.hospital[k];
  const out: string[] = [];
  if ((s.wip ?? 0) > 0) {
    out.push(
      `อยู่ที่จุดนี้ ${fmtNum(s.wip ?? 0)} คน` +
        (s.wipAgeP90 !== null ? ` 90% รอไม่เกิน ${minText(s.wipAgeP90)} (เกณฑ์ ${s.target} นาที)` : "") +
        (s.wipOver ? ` เกินเกณฑ์ ${fmtNum(s.wipOver)} คน` : ""),
    );
  }
  const d = deltaText(s);
  if (s.verdict.growing && d) out.push(`คิวเปลี่ยน ${d} คนเทียบ 1 ชม.ก่อน`);
  if (s.in1h !== null && stageDef(k).hasDone && (s.in1h > 0 || (s.out1h ?? 0) > 0)) {
    out.push(`1 ชม.ล่าสุด เข้า ${fmtNum(s.in1h)} คน ออก ${fmtNum(s.out1h ?? 0)} คน`);
  }
  if (s.done1hN && s.done1hP50 !== null) out.push(`ผู้ที่ผ่านจุดนี้ใน 1 ชม.ล่าสุดรอ มัธยฐาน ${minText(s.done1hP50)}`);
  return out;
}

function FindingBanner({ b, onOpen }: { b: Bottleneck; onOpen: (k: BottleneckMeasureKey) => void }) {
  const f = b.finding;
  if (!f) {
    return (
      <div role="status" className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        <CheckCircle2 size={16} aria-hidden />
        ยังไม่พบคอขวด: ทุกจุดรอไม่ถึง 75% ของเกณฑ์ และคิวไม่เพิ่มขึ้น
      </div>
    );
  }
  const critical = f.level === "critical";
  const dep = b.departments.find((d) => {
    const v = d.stages[f.stage]?.verdict.level;
    return v === "critical" || v === "warn";
  });
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-start justify-between gap-2 rounded-md border px-3 py-2 ${critical ? "border-red-300 bg-red-50 text-red-900" : "border-orange-300 bg-orange-50 text-orange-900"}`}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle size={18} aria-hidden className={`mt-0.5 shrink-0 ${critical ? "text-red-600 motion-safe:animate-pulse" : "text-orange-600"}`} />
        <div>
          <div className="text-sm font-semibold">
            {critical ? "คอขวดตอนนี้" : "จุดที่ต้องเฝ้าระวัง"}: {stageDef(f.stage).label}
            {f.since !== null ? <span className="font-normal"> · ติดต่อเนื่องตั้งแต่ {hourText(f.since)} น.</span> : null}
          </div>
          <ul className="mt-0.5 list-disc pl-4 text-xs">
            {reasonsOf(b, f.stage).map((r) => (
              <li key={r}>{r}</li>
            ))}
            {dep ? <li>แผนกที่หนักสุดของจุดนี้: {dep.name}</li> : null}
          </ul>
        </div>
      </div>
      <button type="button" onClick={() => onOpen(f.stage)} className="rounded-md border border-current px-2 py-0.5 text-xs font-medium hover:bg-white/60">
        ดูรายละเอียด
      </button>
    </div>
  );
}

/** The path as a row of buttons: who is at each point now, how long, heat colour. */
function StagePath({ b, selected, onOpen }: { b: Bottleneck; selected: BottleneckMeasureKey | null; onOpen: (k: BottleneckMeasureKey) => void }) {
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="จุดบริการตามลำดับ">
      {SHOWN_STAGES.map((d, i) => {
        const s = b.hospital[d.key];
        const tone = pressureTone(s.verdict.pressure);
        const isFinding = b.finding?.stage === d.key;
        return (
          <li key={d.key} className="relative">
            <button
              type="button"
              onClick={() => onOpen(d.key)}
              aria-pressed={selected === d.key}
              aria-label={`${d.label}: อยู่ตอนนี้ ${s.wip ?? 0} คน, สถานะ ${LEVEL_TEXT[s.verdict.level]} ดูรายละเอียด`}
              className={`relative h-full w-full rounded-lg border-2 p-2 text-left transition hover:shadow ${isFinding ? "ring-2 ring-offset-1 " + (b.finding?.level === "critical" ? "ring-red-400" : "ring-orange-300") : ""} ${selected === d.key ? "outline outline-2 outline-brand-500" : ""}`}
              style={{ borderColor: TONE_HEX[tone], background: `${TONE_HEX[tone]}14` }}
            >
              {isFinding && b.finding?.level === "critical" ? (
                <span className="absolute -right-1 -top-1 flex h-3 w-3" aria-hidden>
                  <span className="absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75 motion-safe:animate-ping" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
                </span>
              ) : null}
              <div className="flex items-start justify-between gap-1">
                <span className="text-sm font-semibold text-slate-800">{d.label}</span>
                <span className="shrink-0 whitespace-nowrap">
                  <Badge tone={LEVEL_TONE[s.verdict.level]}>{LEVEL_TEXT[s.verdict.level]}</Badge>
                </span>
              </div>
              <div className="mt-1 text-base font-bold tabular-nums text-slate-900">
                {fmtNum(s.wip ?? 0)} <span className="text-xs font-normal text-slate-600">คนตอนนี้</span>
                {deltaText(s) && deltaText(s) !== "0" ? <span className="ml-1 text-xs font-normal text-slate-500">({deltaText(s)} คน จาก 1 ชม.ก่อน)</span> : null}
              </div>
              <div className="text-xs text-slate-600">
                90% รอไม่เกิน {minText(s.wipAgeP90)} · เกณฑ์ {s.target} นาที
              </div>
              <div className="text-xs text-slate-600">
                {d.hasDone ? (
                  <>
                    เสร็จแล้ว มัธยฐาน {minText(s.doneP50)}
                    {s.in1h !== null ? ` · 1 ชม.ล่าสุด เข้า ${fmtNum(s.in1h)} คน ออก ${fmtNum(s.out1h ?? 0)} คน` : ""}
                  </>
                ) : (
                  `เกินเกณฑ์ ${fmtNum(s.wipOver ?? 0)} คน`
                )}
              </div>
            </button>
            {i < SHOWN_STAGES.length - 1 ? (
              <ArrowRight size={14} aria-hidden className="absolute -right-2 top-1/2 z-10 hidden -translate-y-1/2 text-slate-400 lg:block" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** Total time now (120-min target) and the share of each step in the average total. */
function TotalStrip({ b, onOpen }: { b: Bottleneck; onOpen: (k: BottleneckMeasureKey) => void }) {
  const t = b.hospital.total;
  const parts = (["screen", "doctor", "exam", "drug"] as const)
    .map((k) => ({ k, v: b.share[k] ?? null }))
    .filter((p): p is { k: "screen" | "doctor" | "exam" | "drug"; v: number } => p.v !== null && p.v > 0);
  const shareLabel = (k: "screen" | "doctor" | "exam" | "drug") => (k === "exam" ? "พบแพทย์" : stageDef(k).label);
  const colors: Record<string, string> = { screen: "#fbbf24", doctor: "#f97316", exam: "#1f9a8f", drug: "#0d9488" };
  return (
    <div className="grid gap-2 lg:grid-cols-2">
      <button
        type="button"
        onClick={() => onOpen("total")}
        className={`rounded-lg border p-2 text-left text-xs hover:shadow ${toneBadge[pressureTone(t.verdict.pressure)]}`}
      >
        <div className="text-sm font-semibold">{TOTAL_DEF.label} · เกณฑ์ {t.target} นาที</div>
        <div>
          อยู่ในโรงพยาบาลตอนนี้ <b className="tabular-nums">{fmtNum(t.wip ?? 0)}</b> คน · อยู่นานเกิน {t.target} นาทีแล้ว{" "}
          <b className="tabular-nums">{fmtNum(t.wipOver ?? 0)}</b> คน
        </div>
        <div>
          กลับบ้านแล้ว (ปิด visit) {fmtNum(t.doneN ?? 0)} คน: เฉลี่ย {minText(t.doneAvg)} · มัธยฐาน {minText(t.doneP50)} · เกินเกณฑ์{" "}
          {fmtNum(t.doneOver ?? 0)} คน
        </div>
      </button>
      <div className="rounded-lg border border-brand-100 p-2 text-xs">
        <div className="text-sm font-semibold text-slate-700">เวลาเฉลี่ยแต่ละช่วง เทียบเวลารวม (คนที่เสร็จแล้ว)</div>
        {parts.length ? (
          <>
            <div className="mt-1 flex h-3 w-full overflow-hidden rounded-full bg-slate-200" role="img" aria-label={parts.map((p) => `${shareLabel(p.k)} ${p.v}%`).join(", ")}>
              {parts.map((p) => (
                <div key={p.k} style={{ width: `${Math.min(p.v, 100)}%`, background: colors[p.k] }} title={`${shareLabel(p.k)} ${p.v}%`} />
              ))}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 text-slate-600">
              {parts.map((p) => (
                <span key={p.k} className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-sm" style={{ background: colors[p.k] }} aria-hidden />
                  {shareLabel(p.k)} {p.v}%
                </span>
              ))}
            </div>
            <div className="text-slate-500">โดยประมาณ: แต่ละช่วงนับคนที่มีเวลาของช่วงนั้น ส่วนที่เหลือคือช่วงซักประวัติ การเดินระหว่างจุด และขั้นตอนอื่น</div>
          </>
        ) : (
          <div className="mt-1 text-slate-500">ยังไม่มีผู้ป่วยที่เสร็จครบทุกขั้นตอนวันนี้</div>
        )}
      </div>
    </div>
  );
}

/**
 * "คอขวดและเวลารอแต่ละจุด (วันนี้)": the finding, the path, the 3D hall with
 * heat (or a table), and a dialog per point. bottleneck null = no data for
 * today yet; failed = its read failed (the board is shown anyway).
 */
export function OpdBottleneck({
  bottleneck: b,
  failed,
  flow,
  clinics,
}: {
  bottleneck: Bottleneck | null;
  failed: boolean;
  flow: OpdFlow | null;
  clinics: ClinicWait[];
}) {
  const [selected, setSelected] = useState<BottleneckMeasureKey | null>(null);
  const view = useSyncExternalStore(
    (l) => {
      viewListeners.add(l);
      return () => viewListeners.delete(l);
    },
    readView,
    () => "3d" as View,
  );
  const heat = b ? sceneHeatOf(b) : null;

  return (
    <Card
      title="คอขวดและเวลารอแต่ละจุด (วันนี้)"
      action={
        b ? (
          <span className={`text-xs ${b.stale ? "text-red-700" : "text-slate-500"}`}>
            {b.stale ? "ไม่ได้ปรับปรุง · " : ""}ณ {fmtDateTime(b.nowAt)}
          </span>
        ) : null
      }
    >
      <div className="space-y-3">
        {b ? (
          <>
            <FindingBanner b={b} onOpen={setSelected} />
            <StagePath b={b} selected={selected} onOpen={setSelected} />
            <TotalStrip b={b} onOpen={setSelected} />
          </>
        ) : (
          <EmptyState message={failed ? "อ่านข้อมูลคอขวดไม่สำเร็จ แสดงเฉพาะผังจุดรอ" : "ยังไม่มีข้อมูลคอขวดของวันนี้ (รอการซิงก์รอบถัดไป)"} />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-700">ผังจุดบริการ{b ? " · สีและความสูงแท่ง = เวลารอเทียบเกณฑ์ / จำนวนคน" : ""}</h3>
          <div className="flex gap-1" role="group" aria-label="รูปแบบการแสดงผล">
            <Chip active={view === "3d"} onClick={() => writeView("3d")}>
              ภาพ 3 มิติ
            </Chip>
            <Chip active={view === "table"} onClick={() => writeView("table")}>
              ตาราง
            </Chip>
          </div>
        </div>

        {view === "3d" ? (
          <OpdSceneLoader flow={flow} clinics={clinics} heat={heat} selected={selected} onSelect={setSelected} />
        ) : b ? (
          <div className="space-y-3">
            <StageTable b={b} onSelect={setSelected} />
            <h3 className="text-sm font-semibold text-slate-700">แผนกที่ส่งผู้ป่วย (main_dep): จุดที่รอนานที่สุดของแต่ละแผนก</h3>
            <DepartmentTable b={b} stage={null} limit={20} />
          </div>
        ) : (
          <EmptyState message="ยังไม่มีข้อมูลสำหรับตาราง" />
        )}

        <details className="text-xs text-slate-600">
          <summary className="inline-flex cursor-pointer items-center gap-1 text-slate-500">
            <Info size={14} aria-hidden />
            วิธีคิดและเกณฑ์
          </summary>
          <ul className="mt-2 space-y-1">
            {SHOWN_STAGES.map((d) => (
              <li key={d.key}>
                <span className="font-medium">{d.label}</span>
                {b ? ` (เกณฑ์ ${b.hospital[d.key].target} นาที)` : ""}: {d.definition}
              </li>
            ))}
            <li>
              <span className="font-medium">{TOTAL_DEF.label}</span>: {TOTAL_DEF.definition}
            </li>
            <li>
              ไม่แสดงจุดห้องตรวจ เพราะ HOSxP บันทึกเวลาเปิดและปิดตรวจห่างกันเพียงไม่กี่นาที จึงนับคนที่อยู่ในห้องตรวจไม่ได้
            </li>
            <li>
              <span className="font-medium">90% รอไม่เกิน</span> = เรียงเวลารอจากน้อยไปมาก 10 คน คนที่ 9 รอไม่เกินเท่านี้ (มีเพียง 1 ใน 10 ที่รอนานกว่า) ·{" "}
              <span className="font-medium">มัธยฐาน</span> = ครึ่งหนึ่งรอไม่เกินเท่านี้
            </li>
            <li className="pt-1">
              <span className="font-medium">สีของจุด</span> = เวลารอเทียบเกณฑ์ (ค่าที่มากกว่าระหว่างค่า 90% รอไม่เกิน ของคนที่รออยู่ตอนนี้ กับมัธยฐานของคนที่ผ่านจุดใน 1 ชม.ล่าสุด):
              เขียว &lt; 50% · เหลือง 50-75% · ส้ม 75-100% · แดง ≥ 100%
            </li>
            <li>
              <span className="font-medium">คอขวด</span> = เวลารอถึงเกณฑ์ มีคนอยู่อย่างน้อย 5 คน และคิวเพิ่มขึ้น (มากกว่า 1 ชม.ก่อนอย่างน้อย 3 คนและ 20% หรือเข้ามากกว่าออก 3 คนขึ้นไปใน 1
              ชม.) หรือครึ่งหนึ่งของคนที่รอเกินเกณฑ์แล้ว ถ้ามีหลายจุดเลือกจุดที่เวลารอเทียบเกณฑ์สูงสุด ·{" "}
              <span className="font-medium">เฝ้าระวัง</span> = เวลารอ 75% ของเกณฑ์ขึ้นไป หรือคิวเพิ่มขึ้นโดยมีคนอย่างน้อย 5 คน ·{" "}
              <span className="font-medium">ติดตั้งแต่</span> = ชั่วโมงแรกของช่วงล่าสุดที่สิ้นชั่วโมงมีคนค้าง 5 คนขึ้นไป และเข้ามากกว่าออกหรือรอมัธยฐาน 75% ของเกณฑ์ขึ้นไป
            </li>
            <li>
              เกณฑ์รายจุดเป็นค่าตั้งต้นของระบบ (เกณฑ์ของโรงพยาบาลคือเวลารวม 120 นาที) · ไม่รวม ER และ visit นอกสถานที่ · ตัวเลขรายแผนกที่มีผู้ป่วย 1-4 คนไม่แสดง
              {b ? ` · visit ที่อ่านได้ ${fmtNum(b.visits)} ครั้ง มีเวลาตามสูตรจังหวัด ${fmtNum(b.joined)} ครั้ง` : ""}
            </li>
          </ul>
        </details>
      </div>
      {b ? <BottleneckDialog b={b} stage={selected} onClose={() => setSelected(null)} /> : null}
    </Card>
  );
}

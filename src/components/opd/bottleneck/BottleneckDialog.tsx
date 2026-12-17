"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { jamSince } from "@/lib/opd/bottleneck-stats";
import { BOTTLENECK_STAGES, TOTAL_DEF, measureLabel, type BottleneckMeasureKey, type OpdBottleneck } from "@/lib/opd/bottleneck-types";
import { fmtNum } from "../../format";
import { Badge, buttonGhostClass } from "../../ui";
import { DepartmentTable, deltaText, flowText } from "./BottleneckTables";
import { LEVEL_TEXT, LEVEL_TONE, hourText, minText } from "./heat";
import { StageHourlyChart } from "./StageHourlyChart";

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border border-brand-100 p-2">
      <div className="text-xs text-slate-600">{label}</div>
      <div className="text-sm font-semibold tabular-nums">{value}</div>
      {hint ? <div className="text-xs text-slate-500">{hint}</div> : null}
    </div>
  );
}

/** Details of one point: figures now, today per hour, departments (native modal dialog: focus trap and Esc). */
export function BottleneckDialog({ b, stage, onClose }: { b: OpdBottleneck; stage: BottleneckMeasureKey | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (stage && !d.open) d.showModal();
    if (!stage && d.open) d.close();
  }, [stage]);

  const s = stage ? b.hospital[stage] : null;
  const def = stage && stage !== "total" ? BOTTLENECK_STAGES.find((x) => x.key === stage)! : null;
  const hasDone = def ? def.hasDone : true;
  const since = stage && hasDone ? jamSince(b.hourly[stage], b.hospital[stage].target) : null;

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-labelledby="bottleneck-dialog-title"
      className="m-auto w-[min(960px,calc(100vw-1.5rem))] rounded-lg p-0 shadow-xl backdrop:bg-slate-900/40"
    >
      {stage && s ? (
        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="bottleneck-dialog-title" className="text-base font-semibold">
                {measureLabel(stage)}
                <span className="ml-2 align-middle">
                  {stage === "total" ? null : <Badge tone={LEVEL_TONE[s.verdict.level]}>{LEVEL_TEXT[s.verdict.level]}</Badge>}
                </span>
              </h2>
              <p className="text-xs text-slate-500">{def ? def.definition : TOTAL_DEF.definition}</p>
            </div>
            <button type="button" className={buttonGhostClass} onClick={onClose} aria-label="ปิด">
              <X size={14} aria-hidden /> ปิด
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Fact label="อยู่ตอนนี้" value={`${fmtNum(s.wip ?? 0)} คน`} hint={deltaText(s) ? `เทียบ 1 ชม.ก่อน ${deltaText(s)} คน` : undefined} />
            <Fact label="คนที่อยู่ตอนนี้ รอมาแล้ว: มัธยฐาน / 90% รอไม่เกิน (นาที)" value={`${minText(s.wipAgeP50)} / ${minText(s.wipAgeP90)}`} hint={s.wipAgeMax !== null ? `นานสุด ${minText(s.wipAgeMax)}` : undefined} />
            <Fact label={`เกินเกณฑ์ ${s.target} นาที (ตอนนี้)`} value={`${fmtNum(s.wipOver ?? 0)} คน`} />
            <Fact label="1 ชม.ล่าสุด" value={stage === "post" ? "-" : flowText(s, hasDone)} hint={hasDone && s.done1hP50 !== null ? `ออกแล้วรอ มัธยฐาน ${minText(s.done1hP50)}` : undefined} />
            <Fact
              label="เสร็จแล้ววันนี้ เฉลี่ย / มัธยฐาน"
              value={hasDone ? `${minText(s.doneAvg)} / ${minText(s.doneP50)}` : "-"}
              hint={hasDone && s.doneN ? `${fmtNum(s.doneN)} คน · 90% รอไม่เกิน ${minText(s.doneP90)}` : undefined}
            />
            <Fact label="เสร็จแล้วเกินเกณฑ์" value={hasDone ? `${fmtNum(s.doneOver ?? 0)} คน` : "-"} hint={since !== null ? `ติดต่อเนื่องตั้งแต่ ${hourText(since)} น.` : undefined} />
          </div>

          <section aria-label="แนวโน้มรายชั่วโมงวันนี้">
            <h3 className="mb-1 text-sm font-semibold">แนวโน้มรายชั่วโมงวันนี้</h3>
            <StageHourlyChart hours={b.hourly[stage]} target={s.target} since={since} hasDone={hasDone} label={measureLabel(stage)} />
          </section>

          <section aria-label="รายแผนก">
            <h3 className="mb-1 text-sm font-semibold">แยกตามแผนกที่ส่งผู้ป่วย (main_dep)</h3>
            <DepartmentTable b={b} stage={stage} />
          </section>
        </div>
      ) : null}
    </dialog>
  );
}

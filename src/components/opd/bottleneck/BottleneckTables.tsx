import {
  SHOWN_STAGES,
  TOTAL_DEF,
  measureLabel,
  type BottleneckMeasureKey,
  type BottleneckStageKey,
  type OpdBottleneck,
  type StageResult,
} from "@/lib/opd/bottleneck-types";
import { fmtNum } from "../../format";
import { Badge } from "../../ui";
import { LEVEL_TEXT, LEVEL_TONE, minText, pressureTone } from "./heat";

const n = (v: number | null): string => (v === null ? "-" : fmtNum(v));
const hiddenCell = <span className="text-slate-400" title="ไม่แสดงค่าที่มาจาก 1-4 คน">ไม่แสดง</span>;

/** In / out of the last hour, "เข้า 30 · ออก 18". */
export function flowText(s: StageResult, hasOut = true): string {
  if (s.in1h === null) return "-";
  return hasOut ? `เข้า ${fmtNum(s.in1h)} คน · ออก ${fmtNum(s.out1h ?? 0)} คน` : `เข้า ${fmtNum(s.in1h)} คน`;
}

/** WIP change against 60 min ago: "+8" / "-3" / "0". */
export function deltaText(s: StageResult): string | null {
  if (s.wip === null || s.wip1hAgo === null) return null;
  const d = s.wip - s.wip1hAgo;
  return d > 0 ? `+${fmtNum(d)}` : fmtNum(d);
}

/** Every stage of the hospital as a table (the accessible view of the 3D hall). */
export function StageTable({ b, onSelect }: { b: OpdBottleneck; onSelect: (k: BottleneckMeasureKey) => void }) {
  const keys: BottleneckMeasureKey[] = [...SHOWN_STAGES.map((s) => s.key), "total"];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-xs">
        <caption className="sr-only">เวลารอและจำนวนคนแต่ละจุดของวันนี้ ทั้งโรงพยาบาล</caption>
        <thead>
          <tr className="border-b border-brand-100 text-left text-slate-600">
            <th scope="col" className="py-1.5 pr-2 font-medium">จุด</th>
            <th scope="col" className="px-2 text-right font-medium">อยู่ตอนนี้</th>
            <th scope="col" className="px-2 text-right font-medium">เทียบ 1 ชม.ก่อน</th>
            <th scope="col" className="px-2 text-right font-medium">90% รอไม่เกิน (นาที) ตอนนี้</th>
            <th scope="col" className="px-2 text-right font-medium">เกินเกณฑ์ (ตอนนี้)</th>
            <th scope="col" className="px-2 font-medium">1 ชม.ล่าสุด</th>
            <th scope="col" className="px-2 text-right font-medium">เสร็จแล้ว: มัธยฐาน / 90% รอไม่เกิน</th>
            <th scope="col" className="px-2 text-right font-medium">เกินเกณฑ์ (เสร็จแล้ว)</th>
            <th scope="col" className="px-2 font-medium">สถานะ</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const s = b.hospital[k];
            const def = k === "total" ? null : SHOWN_STAGES.find((d) => d.key === k)!;
            const hasDone = def ? def.hasDone : true;
            return (
              <tr key={k} className="border-b border-slate-100">
                <th scope="row" className="py-1.5 pr-2 text-left font-medium">
                  <button type="button" className="text-brand-700 underline-offset-2 hover:underline" onClick={() => onSelect(k)}>
                    {measureLabel(k)}
                  </button>
                  <span className="ml-1 text-slate-400">(เกณฑ์ {s.target} นาที)</span>
                </th>
                <td className="px-2 text-right tabular-nums">{n(s.wip)}</td>
                <td className="px-2 text-right tabular-nums">{deltaText(s) !== null ? `${deltaText(s)} คน` : "-"}</td>
                <td className="px-2 text-right tabular-nums">{minText(s.wipAgeP90)}</td>
                <td className="px-2 text-right tabular-nums">{n(s.wipOver)}</td>
                <td className="px-2 tabular-nums">{k === "post" ? "-" : flowText(s, hasDone)}</td>
                <td className="px-2 text-right tabular-nums">
                  {hasDone ? `${minText(s.doneP50)} / ${minText(s.doneP90)}` : "-"}
                  {hasDone && s.doneN ? <span className="ml-1 text-slate-400">({fmtNum(s.doneN)})</span> : null}
                </td>
                <td className="px-2 text-right tabular-nums">{hasDone ? n(s.doneOver) : "-"}</td>
                <td className="px-2">
                  {k === "total" ? (
                    <Badge tone={pressureTone(s.verdict.pressure)}>{s.verdict.pressure === null ? "-" : `${Math.round(s.verdict.pressure * 100)}% ของเกณฑ์`}</Badge>
                  ) : (
                    <Badge tone={LEVEL_TONE[s.verdict.level]}>{LEVEL_TEXT[s.verdict.level]}</Badge>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-slate-500">{TOTAL_DEF.label}: {TOTAL_DEF.definition}</p>
    </div>
  );
}

/**
 * Departments (ovst.main_dep) of one stage, or their worst stage when
 * stage is null. Cells of 1-4 people are not shown.
 */
export function DepartmentTable({
  b,
  stage,
  limit = 12,
}: {
  b: OpdBottleneck;
  stage: BottleneckStageKey | "total" | null;
  limit?: number;
}) {
  const rows = b.departments
    .map((d) => {
      const k = stage ?? d.worst;
      const s = k ? d.stages[k] : undefined;
      return { d, k, s };
    })
    .filter((r): r is { d: (typeof b.departments)[number]; k: BottleneckMeasureKey; s: StageResult } => Boolean(r.k && r.s))
    .filter((r) => (r.s.wip ?? 0) > 0 || (r.s.doneN ?? 0) > 0 || r.s.suppressed)
    .sort((a, c) => (c.s.verdict.pressure ?? -1) - (a.s.verdict.pressure ?? -1) || (c.s.wip ?? 0) - (a.s.wip ?? 0));
  if (rows.length === 0) return <p className="text-xs text-slate-500">ยังไม่มีข้อมูลรายแผนก</p>;
  const shown = rows.slice(0, limit);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-xs">
        <caption className="sr-only">{stage ? `แผนกที่ส่งผู้ป่วย (main_dep) ของจุด${measureLabel(stage)}` : "แผนกที่ส่งผู้ป่วย (main_dep) และจุดที่รอนานที่สุดของแต่ละแผนก"}</caption>
        <thead>
          <tr className="border-b border-brand-100 text-left text-slate-600">
            <th scope="col" className="py-1.5 pr-2 font-medium">แผนก (main_dep)</th>
            {stage ? null : <th scope="col" className="px-2 font-medium">จุดที่หนักสุด</th>}
            <th scope="col" className="px-2 text-right font-medium">อยู่ตอนนี้</th>
            <th scope="col" className="px-2 text-right font-medium">90% รอไม่เกิน (นาที)</th>
            <th scope="col" className="px-2 text-right font-medium">เกินเกณฑ์</th>
            <th scope="col" className="px-2 text-right font-medium">เสร็จแล้ว มัธยฐาน</th>
            <th scope="col" className="px-2 font-medium">สถานะ</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ d, k, s }) => (
            <tr key={d.code} className="border-b border-slate-100">
              <th scope="row" className="max-w-[16rem] truncate py-1.5 pr-2 text-left font-normal" title={d.name}>
                {d.name}
              </th>
              {stage ? null : <td className="px-2">{measureLabel(k)}</td>}
              <td className="px-2 text-right tabular-nums">{s.wip === null ? hiddenCell : fmtNum(s.wip)}</td>
              <td className="px-2 text-right tabular-nums">{s.wip === null ? hiddenCell : minText(s.wipAgeP90)}</td>
              <td className="px-2 text-right tabular-nums">{s.wipOver === null ? hiddenCell : fmtNum(s.wipOver)}</td>
              <td className="px-2 text-right tabular-nums">{s.doneN === null ? hiddenCell : minText(s.doneP50)}</td>
              <td className="px-2">
                <Badge tone={LEVEL_TONE[s.verdict.level]}>{LEVEL_TEXT[s.verdict.level]}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-slate-500">
        {rows.length > shown.length ? `แสดง ${shown.length} จาก ${rows.length} แผนก เรียงจากรอนานเทียบเกณฑ์มากสุด · ` : ""}
        ช่องที่มีผู้ป่วย 1-4 คนไม่แสดงตัวเลข (และอาจซ่อนอีกช่องหนึ่งเพื่อไม่ให้คำนวณย้อนได้)
      </p>
    </div>
  );
}

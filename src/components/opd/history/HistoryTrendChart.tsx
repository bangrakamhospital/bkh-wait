"use client";

import type { HistoryTrendPoint } from "@/lib/opd/history-types";
import { Card, EmptyState } from "../../ui";
import { fmtNum } from "../../format";
import { useElementWidth } from "./useElementWidth";
import {
  SUPPRESSED_NOTE,
  fmtThaiDate,
  fmtThaiMonth,
  fmtThaiMonthShort,
  niceMax,
  roundMin,
  statText,
  visibleAvg,
} from "./historyFormat";

const H = 240;
const PAD = { l: 44, r: 30, t: 16, b: 32 };

type Run = { i: number; v: number }[];

/** Consecutive visible points; a missing or suppressed point ends the run (a gap, never zero). */
function runsOf(values: (number | null)[]): Run[] {
  const runs: Run[] = [];
  let cur: Run = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (cur.length) runs.push(cur);
      cur = [];
    } else cur.push({ i, v });
  });
  if (cur.length) runs.push(cur);
  return runs;
}

const keyLabel = (key: string): string => (key.length === 7 ? fmtThaiMonth(key) : fmtThaiDate(key));
const tickLabel = (key: string): string => {
  if (key.length === 7) return fmtThaiMonthShort(key);
  const [, m, d] = key.split("-").map(Number);
  return `${d}/${m}`;
};

/** Average waits per day (or month) of both segments; gaps where a value is missing or suppressed. */
export function HistoryTrendChart({
  points,
  granularity,
  scopeLabel,
}: {
  points: HistoryTrendPoint[];
  granularity: "day" | "month";
  scopeLabel: string;
}) {
  const [wrap, W] = useElementWidth(points.length);
  const title = `แนวโน้มเวลารอเฉลี่ย${granularity === "day" ? "รายวัน" : "รายเดือน"}`;

  if (points.length < 2) {
    return (
      <Card title={title}>
        <p className="mb-2 text-xs text-slate-500">ขอบเขต: {scopeLabel}</p>
        <EmptyState message="ช่วงนี้มีข้อมูลไม่ถึง 2 จุด จึงยังไม่แสดงกราฟแนวโน้ม เลือกช่วงเวลาที่ยาวขึ้นเพื่อดูแนวโน้ม" />
      </Card>
    );
  }

  const a = points.map((p) => visibleAvg(p.screenToDoctor));
  const b = points.map((p) => visibleAvg(p.doctorToRx));
  const all = [...a, ...b].filter((v): v is number => v !== null);
  const maxY = niceMax(Math.max(10, ...all));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const base = PAD.t + ih;
  const n = points.length;
  const x = (i: number) => PAD.l + (n === 1 ? iw / 2 : (iw * i) / (n - 1));
  const y = (v: number) => base - (v / maxY) * ih;
  const step = Math.max(1, Math.ceil(n / Math.max(Math.floor(iw / 52), 1)));
  const path = (r: Run) => r.map((p, k) => `${k === 0 ? "M" : "L"}${x(p.i)},${y(p.v)}`).join(" ");

  const summary = (label: string, vals: (number | null)[]): string => {
    const vis = vals.filter((v): v is number => v !== null);
    if (vis.length === 0) return `${label}: ไม่มีค่าที่แสดงได้`;
    return `${label}: ตั้งแต่ ${roundMin(Math.min(...vis))} ถึง ${roundMin(Math.max(...vis))} นาที จาก ${vis.length} จุด`;
  };

  return (
    <Card title={title}>
      <p className="mb-2 text-xs text-slate-500">
        ขอบเขต: {scopeLabel} · ค่าเฉลี่ย (นาที) จากผู้ป่วยทุกรายที่วัดเวลาได้ในแต่ละ{granularity === "day" ? "วัน" : "เดือน"} · ช่องว่างในเส้น
        คือไม่มีข้อมูลหรือปกปิด
      </p>
      <p className="sr-only">
        {`กราฟเส้น ${n} จุด ${summary("ซักประวัติ ถึง พบแพทย์", a)} ${summary("พบแพทย์ ถึง รับยา", b)} ดูรายละเอียดทุกจุดได้ในตารางใต้กราฟ`}
      </p>
      <div ref={wrap} className="w-full min-w-0 overflow-hidden">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`กราฟเส้นเวลารอเฉลี่ย ขอบเขต ${scopeLabel}`}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.l} x2={W - PAD.r} y1={base - ih * f} y2={base - ih * f} className="stroke-slate-200" />
              <text x={PAD.l - 6} y={base - ih * f + 4} textAnchor="end" className="fill-slate-500 text-xs">
                {fmtNum(Math.round(maxY * f))}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % step === 0 ? (
              <text key={p.key} x={x(i)} y={H - 10} textAnchor="middle" className="fill-slate-600 text-xs">
                {tickLabel(p.key)}
              </text>
            ) : null,
          )}
          {runsOf(a).map((r) => (
            <path key={`a${r[0].i}`} d={path(r)} fill="none" strokeWidth={2} className="stroke-brand-600" />
          ))}
          {runsOf(b).map((r) => (
            <path key={`b${r[0].i}`} d={path(r)} fill="none" strokeWidth={2} strokeDasharray="6 4" className="stroke-amber-600" />
          ))}
          {a.map((v, i) =>
            v === null ? null : (
              <circle key={`ca${i}`} cx={x(i)} cy={y(v)} r={3.5} className="fill-brand-600">
                <title>{`${keyLabel(points[i].key)} ซักประวัติ → พบแพทย์ เฉลี่ย ${roundMin(v)} นาที`}</title>
              </circle>
            ),
          )}
          {b.map((v, i) =>
            v === null ? null : (
              <rect key={`cb${i}`} x={x(i) - 3.5} y={y(v) - 3.5} width={7} height={7} className="fill-amber-600">
                <title>{`${keyLabel(points[i].key)} พบแพทย์ → รับยา เฉลี่ย ${roundMin(v)} นาที`}</title>
              </rect>
            ),
          )}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1">
          <svg width="28" height="8" aria-hidden>
            <line x1="0" x2="28" y1="4" y2="4" strokeWidth={2} className="stroke-brand-600" />
            <circle cx="14" cy="4" r="3" className="fill-brand-600" />
          </svg>
          ซักประวัติ → พบแพทย์ (เส้นทึบ จุดกลม)
        </span>
        <span className="inline-flex items-center gap-1">
          <svg width="28" height="8" aria-hidden>
            <line x1="0" x2="28" y1="4" y2="4" strokeWidth={2} strokeDasharray="6 4" className="stroke-amber-600" />
            <rect x="10" y="1" width="6" height="6" className="fill-amber-600" />
          </svg>
          พบแพทย์ → รับยา (เส้นประ จุดเหลี่ยม)
        </span>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs font-medium text-brand-700">ดูข้อมูลเป็นตาราง</summary>
        <div className="mt-2 max-h-80 overflow-auto">
          <table className="w-full min-w-[480px] text-xs">
            <caption className="sr-only">ข้อมูลแนวโน้มเวลารอเฉลี่ย ขอบเขต {scopeLabel}</caption>
            <thead className="sticky top-0 bg-surface text-slate-600">
              <tr className="border-b border-brand-100">
                <th scope="col" className="py-1 pr-3 text-left font-medium">{granularity === "day" ? "วันที่" : "เดือน"}</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">พบแพทย์ (ราย)</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">ซักประวัติ → พบแพทย์ เฉลี่ย (นาที)</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">พบแพทย์ → รับยา เฉลี่ย (นาที)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {points.map((p) => (
                <tr key={p.key}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{keyLabel(p.key)}</th>
                  <td className="py-1 pr-3 text-right tabular-nums">{fmtNum(p.seen)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{statText(p.screenToDoctor, "avgMinutes")}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{statText(p.doctorToRx, "avgMinutes")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-slate-500">{SUPPRESSED_NOTE} · &quot;-&quot; = ไม่มีข้อมูลเวลา</p>
        </div>
      </details>
    </Card>
  );
}

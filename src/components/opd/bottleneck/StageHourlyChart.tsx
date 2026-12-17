"use client";

import { useEffect, useRef, useState } from "react";
import type { BottleneckHour } from "@/lib/opd/bottleneck-types";
import { fmtNum } from "../../format";
import { EmptyState } from "../../ui";
import { hourText } from "./heat";

const H = 208;
const PAD = { l: 36, r: 44, t: 14, b: 26 };

const niceMax = (v: number) => {
  if (v <= 5) return 5;
  if (v <= 10) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.ceil(v / p) * p;
};

/**
 * One stage today per hour: entered (bars, brand) vs left (bars, green),
 * people in it at the end of the hour (line, orange) and the median of the
 * values completed in the hour (dots, right axis) against the target (dashed).
 * since: the first jammed hour (shaded).
 */
export function StageHourlyChart({
  hours,
  target,
  since,
  hasDone,
  label,
}: {
  hours: BottleneckHour[];
  target: number;
  since: number | null;
  hasDone: boolean;
  label: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const update = () => setWidth(Math.max(Math.floor(el.clientWidth), 320));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (hours.length === 0) return <EmptyState message="ยังไม่มีข้อมูลรายชั่วโมงของจุดนี้วันนี้" />;

  const first = hours[0].hour;
  const last = hours[hours.length - 1].hour;
  const span = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const byHour = new Map(hours.map((h) => [h.hour, h]));
  const W = width;
  const maxCount = niceMax(Math.max(...hours.map((h) => Math.max(h.inN, h.outN, h.wipEnd))));
  const maxWait = niceMax(Math.max(target * 1.25, ...hours.map((h) => h.doneP50 ?? 0)));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const slot = iw / span.length;
  const bw = Math.min(slot * 0.32, 18);
  const base = PAD.t + ih;
  const yC = (v: number) => base - (v / maxCount) * ih;
  const yW = (v: number) => base - (Math.max(v, 0) / maxWait) * ih;
  const xC = (i: number) => PAD.l + slot * i + slot / 2;
  const wipPath = span
    .map((h, i) => ({ i, v: byHour.get(h)?.wipEnd ?? null }))
    .filter((p): p is { i: number; v: number } => p.v !== null)
    .map((p, k) => `${k === 0 ? "M" : "L"}${xC(p.i)},${yC(p.v)}`)
    .join(" ");
  const sinceIdx = since === null ? -1 : span.indexOf(since);

  return (
    <div ref={wrap} className="w-full">
      <svg width={W} height={H} className="block" role="img" aria-label={`กราฟรายชั่วโมงวันนี้ของจุด${label}: เข้า ออก จำนวนคนค้าง และเวลารอมัธยฐาน`}>
        {sinceIdx >= 0 ? (
          <rect x={PAD.l + slot * sinceIdx} y={PAD.t} width={slot * (span.length - sinceIdx)} height={ih} className="fill-red-50" />
        ) : null}
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PAD.l} x2={W - PAD.r} y1={base - ih * f} y2={base - ih * f} className="stroke-slate-200" />
            <text x={PAD.l - 6} y={base - ih * f + 4} textAnchor="end" className="fill-slate-500 text-xs">
              {fmtNum(Math.round(maxCount * f))}
            </text>
            {hasDone ? (
              <text x={W - PAD.r + 6} y={base - ih * f + 4} className="fill-amber-700 text-xs">
                {fmtNum(Math.round(maxWait * f))}
              </text>
            ) : null}
          </g>
        ))}
        {hasDone ? (
          <line x1={PAD.l} x2={W - PAD.r} y1={yW(target)} y2={yW(target)} strokeDasharray="4 3" className="stroke-red-400">
            <title>{`เกณฑ์ ${target} นาที`}</title>
          </line>
        ) : null}
        {span.map((h, i) => {
          const p = byHour.get(h);
          const inN = p?.inN ?? 0;
          const outN = p?.outN ?? 0;
          return (
            <g key={h}>
              <rect x={xC(i) - bw - 1} y={yC(inN)} width={bw} height={base - yC(inN)} rx={2} className="fill-brand-500">
                <title>{`${hourText(h)} เข้า ${inN} คน`}</title>
              </rect>
              <rect x={xC(i) + 1} y={yC(outN)} width={bw} height={base - yC(outN)} rx={2} className="fill-emerald-500">
                <title>{`${hourText(h)} ออก ${outN} คน`}</title>
              </rect>
              <text x={xC(i)} y={H - 8} textAnchor="middle" className="fill-slate-600 text-xs">
                {String(h).padStart(2, "0")}
              </text>
            </g>
          );
        })}
        {wipPath ? <path d={wipPath} fill="none" strokeWidth={2} className="stroke-orange-500" /> : null}
        {span.map((h, i) => {
          const p = byHour.get(h);
          return p ? (
            <circle key={`w${h}`} cx={xC(i)} cy={yC(p.wipEnd)} r={3} className="fill-orange-500">
              <title>{`${hourText(h)} ค้างอยู่ ${p.wipEnd} คน (สิ้นชั่วโมง)`}</title>
            </circle>
          ) : null;
        })}
        {hasDone
          ? span.map((h, i) => {
              const v = byHour.get(h)?.doneP50 ?? null;
              return v === null ? null : (
                <rect key={`d${h}`} x={xC(i) - 4} y={yW(v) - 4} width={8} height={8} transform={`rotate(45 ${xC(i)} ${yW(v)})`} className="fill-amber-500">
                  <title>{`${hourText(h)} เวลารอมัธยฐานของคนที่ออกในชั่วโมงนี้ ${Math.round(v)} นาที`}</title>
                </rect>
              );
            })
          : null}
      </svg>
      <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-brand-500" /> เข้า (คน)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500" /> ออก (คน)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-0.5 w-4 bg-orange-500" /> ค้างอยู่สิ้นชั่วโมง (คน)
        </span>
        {hasDone ? (
          <>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rotate-45 bg-amber-500" /> เวลารอมัธยฐาน (นาที, แกนขวา)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-4 border-t-2 border-dashed border-red-400" /> เกณฑ์ {target} นาที
            </span>
          </>
        ) : null}
        {sinceIdx >= 0 ? (
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-4 bg-red-50 ring-1 ring-red-200" /> ช่วงที่ติด (ตั้งแต่ {hourText(since!)})
          </span>
        ) : null}
      </div>
    </div>
  );
}

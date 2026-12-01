"use client";

import type { HistoryHour } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { useElementWidth } from "./useElementWidth";
import { SUPPRESSED_TEXT, niceMax, roundMin } from "./historyFormat";

const H = 224;
const PAD = { l: 40, r: 12, t: 16, b: 28 };

const hourRange = (h: number): string => `${String(h).padStart(2, "0")}:00-${String(h).padStart(2, "0")}:59`;

/** Average screening -> doctor wait by the hour the exam started. Hours with no visits are skipped. */
export function HistoryHourChart({ hours }: { hours: HistoryHour[] }) {
  const shown = hours.filter((h) => h.seen > 0);
  const [wrap, W] = useElementWidth(shown.length);
  if (shown.length === 0) return null;

  const vals = shown.map((h) => (h.suppressed ? null : h.avgMinutes));
  const maxY = niceMax(Math.max(10, ...vals.map((v) => v ?? 0)));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const base = PAD.t + ih;
  const slot = iw / shown.length;
  const bw = Math.min(slot * 0.6, 28);
  const y = (v: number) => base - (v / maxY) * ih;

  return (
    <div>
      <div ref={wrap} className="w-full min-w-0 overflow-hidden">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full"
          role="img"
          aria-label="กราฟแท่งเวลาซักประวัติถึงพบแพทย์เฉลี่ยตามชั่วโมงที่เริ่มตรวจ ดูรายละเอียดในตารางใต้กราฟ"
        >
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.l} x2={W - PAD.r} y1={base - ih * f} y2={base - ih * f} className="stroke-slate-200" />
              <text x={PAD.l - 6} y={base - ih * f + 4} textAnchor="end" className="fill-slate-500 text-xs">
                {fmtNum(Math.round(maxY * f))}
              </text>
            </g>
          ))}
          {shown.map((h, i) => {
            const cx = PAD.l + slot * i + slot / 2;
            const v = vals[i];
            return (
              <g key={h.hour}>
                {v === null ? (
                  <rect x={cx - bw / 2} y={base - 14} width={bw} height={14} rx={2} fill="none" strokeDasharray="3 2" className="stroke-slate-400">
                    <title>{`${hourRange(h.hour)} ${h.suppressed ? SUPPRESSED_TEXT : "ไม่มีข้อมูลเวลา"}`}</title>
                  </rect>
                ) : (
                  <rect x={cx - bw / 2} y={y(v)} width={bw} height={base - y(v)} rx={2} className="fill-brand-500">
                    <title>{`${hourRange(h.hour)} เฉลี่ย ${roundMin(v)} นาที (${fmtNum(h.seen)} ราย)`}</title>
                  </rect>
                )}
                <text x={cx} y={H - 8} textAnchor="middle" className="fill-slate-600 text-xs">
                  {String(h.hour).padStart(2, "0")}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-1 flex flex-wrap gap-4 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-brand-500" /> ซักประวัติ → พบแพทย์ เฉลี่ย (นาที)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm border border-dashed border-slate-400" /> ปกปิดหรือไม่มีข้อมูลเวลา
        </span>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs font-medium text-brand-700">ดูข้อมูลเป็นตาราง</summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full min-w-[360px] text-xs">
            <caption className="sr-only">เวลารอเฉลี่ยตามชั่วโมงที่เริ่มตรวจ</caption>
            <thead className="sticky top-0 bg-surface text-slate-600">
              <tr className="border-b border-brand-100">
                <th scope="col" className="py-1 pr-3 text-left font-medium">ชั่วโมงที่เริ่มตรวจ</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">พบแพทย์ (ราย)</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">เฉลี่ย (นาที)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {shown.map((h) => (
                <tr key={h.hour}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{hourRange(h.hour)}</th>
                  <td className="py-1 pr-3 text-right tabular-nums">{fmtNum(h.seen)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">
                    {h.suppressed ? SUPPRESSED_TEXT : h.avgMinutes === null ? "-" : roundMin(h.avgMinutes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

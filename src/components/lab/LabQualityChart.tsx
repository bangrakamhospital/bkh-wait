"use client";

import { EQA_TARGET_PCT, IQC_TARGET_PCT } from "@/lib/lab/quality";
import type { LabQualityMonth } from "@/lib/lab/types";
import { fmtThaiMonth, fmtThaiMonthShort } from "../opd/history/historyFormat";
import { useElementWidth } from "../opd/history/useElementWidth";
import { pctText } from "./labFormat";

const H = 240;
const PAD = { l: 44, r: 16, t: 16, b: 32 };

const SERIES = [
  { key: "iqcPct", label: "% IQC run ที่ยอมรับ", stroke: "stroke-brand-600", fill: "fill-brand-600", target: IQC_TARGET_PCT },
  { key: "eqaPct", label: "% EQA analyte ที่ยอมรับได้", stroke: "stroke-amber-600", fill: "fill-amber-600", target: EQA_TARGET_PCT },
] as const;

/**
 * Monthly % IQC accepted and % EQA acceptable of the fiscal year (two lines,
 * axis from the lowest value - 5 to 100 so a 97-99% series stays readable).
 */
export function LabQualityChart({ months, fyBE }: { months: LabQualityMonth[]; fyBE: number }) {
  const [wrap, W] = useElementWidth(months.length);
  const values = months.flatMap((m) => [m.iqcPct, m.eqaPct]).filter((v): v is number => v !== null);
  const minY = Math.max(0, Math.floor((Math.min(90, ...values) - 5) / 10) * 10);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const base = PAD.t + ih;
  const slot = iw / Math.max(months.length, 1);
  const xc = (i: number) => PAD.l + slot * i + slot / 2;
  const y = (v: number) => base - ((v - minY) / (100 - minY)) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => minY + (100 - minY) * f);

  return (
    <>
      <div ref={wrap} className="w-full min-w-0 overflow-hidden">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label={`กราฟเส้น % IQC และ % EQA รายเดือน ปีงบ ${fyBE}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="stroke-slate-200" />
              <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" className="fill-slate-500 text-xs">
                {Math.round(t)}%
              </text>
            </g>
          ))}
          {SERIES.map((s) => (
            <line key={`t-${s.key}`} x1={PAD.l} x2={W - PAD.r} y1={y(s.target)} y2={y(s.target)} strokeDasharray="4 4" className={`${s.stroke} opacity-50`} />
          ))}
          {months.map((m, i) => (
            <text key={m.key} x={xc(i)} y={H - 10} textAnchor="middle" className="fill-slate-600 text-xs">
              {fmtThaiMonthShort(m.key)}
            </text>
          ))}
          {SERIES.map((s) => {
            const pts = months.map((m, i) => (m[s.key] === null ? null : { x: xc(i), y: y(m[s.key] as number) }));
            const d = pts.reduce((acc, p, i) => (p ? `${acc}${acc && pts[i - 1] ? "L" : "M"}${p.x},${p.y}` : acc), "");
            return (
              <g key={s.key}>
                {d ? <path d={d} fill="none" strokeWidth={2} className={s.stroke} /> : null}
                {pts.map((p, i) =>
                  p ? (
                    <circle key={months[i].key} cx={p.x} cy={p.y} r={3.5} className={s.fill}>
                      <title>{`${fmtThaiMonth(months[i].key)} ${s.label} ${pctText(months[i][s.key])}`}</title>
                    </circle>
                  ) : null,
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1">
            <svg width="24" height="8" aria-hidden>
              <line x1="0" x2="24" y1="4" y2="4" strokeWidth={2} className={s.stroke} />
            </svg>
            {s.label} (เป้า ≥ {s.target}% เส้นประ)
          </span>
        ))}
      </div>
    </>
  );
}

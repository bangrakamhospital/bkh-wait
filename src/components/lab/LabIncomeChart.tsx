"use client";

import type { LabMonth } from "@/lib/lab/types";
import { fmtThaiMonth, fmtThaiMonthShort, niceMax } from "../opd/history/historyFormat";
import { useElementWidth } from "../opd/history/useElementWidth";
import { bahtText } from "./labFormat";

const H = 240;
const PAD = { l: 72, r: 16, t: 16, b: 32 };

/** Lab income per month, OPD and IPD stacked (width measured, so the text stays text-xs). */
export function LabIncomeChart({ months, fyBE }: { months: LabMonth[]; fyBE: number }) {
  const [wrap, W] = useElementWidth(months.length);
  const totals = months.map((m) => m.incomeOpd + m.incomeIpd);
  const maxY = niceMax(Math.max(1000, ...totals));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const base = PAD.t + ih;
  const slot = iw / Math.max(months.length, 1);
  const bw = Math.min(40, slot * 0.6);
  const xc = (i: number) => PAD.l + slot * i + slot / 2;
  const y = (v: number) => base - (v / maxY) * ih;
  return (
    <div ref={wrap} className="w-full min-w-0 overflow-hidden">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label={`กราฟแท่งรายได้ค่าตรวจรายเดือน ปีงบ ${fyBE}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={PAD.l} x2={W - PAD.r} y1={base - ih * f} y2={base - ih * f} className="stroke-slate-200" />
            <text x={PAD.l - 6} y={base - ih * f + 4} textAnchor="end" className="fill-slate-500 text-xs">
              {bahtText(maxY * f)}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const hOpd = base - y(m.incomeOpd);
          const hIpd = base - y(m.incomeIpd);
          return (
            <g key={m.key}>
              {m.incomeOpd > 0 ? (
                <rect x={xc(i) - bw / 2} y={base - hOpd} width={bw} height={hOpd} className="fill-brand-500">
                  <title>{`${fmtThaiMonth(m.key)} ผู้ป่วยนอก ${bahtText(m.incomeOpd)} บาท`}</title>
                </rect>
              ) : null}
              {m.incomeIpd > 0 ? (
                <rect x={xc(i) - bw / 2} y={base - hOpd - hIpd} width={bw} height={hIpd} className="fill-sky-500">
                  <title>{`${fmtThaiMonth(m.key)} ผู้ป่วยใน ${bahtText(m.incomeIpd)} บาท`}</title>
                </rect>
              ) : null}
              <text x={xc(i)} y={H - 10} textAnchor="middle" className="fill-slate-600 text-xs">
                {fmtThaiMonthShort(m.key)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

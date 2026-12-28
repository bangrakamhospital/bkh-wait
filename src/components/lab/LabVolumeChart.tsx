"use client";

import { LAB_DEPTS, LAB_DEPT_LABEL, LAB_TAT_TARGET_MIN, type LabDept, type LabMonth } from "@/lib/lab/types";
import { pct } from "@/lib/lab/stats";
import { Card } from "../ui";
import { fmtNum } from "../format";
import { fmtThaiMonth, fmtThaiMonthShort, niceMax } from "../opd/history/historyFormat";
import { useElementWidth } from "../opd/history/useElementWidth";
import { numText, pctText } from "./labFormat";

const H = 280;
const PAD = { l: 52, r: 44, t: 16, b: 32 };

const DEPT_FILL: Record<LabDept, string> = { OPD: "fill-brand-500", IPD: "fill-sky-500", ER: "fill-rose-400" };
const DEPT_BG: Record<LabDept, string> = { OPD: "bg-brand-500", IPD: "bg-sky-500", ER: "bg-rose-400" };

/** Orders per month of the fiscal year, stacked by department, with the % of OPD orders within target (line). */
export function LabVolumeChart({ months, fyBE }: { months: LabMonth[]; fyBE: number }) {
  const [wrap, W] = useElementWidth(months.length);
  const target = LAB_TAT_TARGET_MIN.OPD;
  const totals = months.map((m) => LAB_DEPTS.reduce((n, d) => n + m.orders[d], 0));
  const maxY = niceMax(Math.max(10, ...totals));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const base = PAD.t + ih;
  const n = Math.max(months.length, 1);
  const slot = iw / n;
  const bw = Math.min(40, slot * 0.6);
  const xc = (i: number) => PAD.l + slot * i + slot / 2;
  const y = (v: number) => base - (v / maxY) * ih;
  const yp = (v: number) => base - (v / 100) * ih;
  const within = months.map((m) => pct(m.opdWithin, m.opdN));
  const points = within.map((v, i) => (v === null ? null : { x: xc(i), y: yp(v) }));
  const path = points.reduce((s, p, i) => (p ? `${s}${s && points[i - 1] ? "L" : "M"}${p.x},${p.y}` : s), "");

  return (
    <Card title={`ปริมาณใบสั่งรายเดือน ปีงบ ${fyBE}`}>
      <p className="mb-2 text-xs text-slate-500">
        แท่ง = จำนวนใบสั่ง แยก OPD / IPD / ER (แกนซ้าย) · เส้น = % ใบสั่ง OPD ที่รายงานผลภายใน {target} นาที นับจากรับสิ่งส่งตรวจ (แกนขวา 0-100%)
      </p>
      <div ref={wrap} className="w-full min-w-0 overflow-hidden">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label={`กราฟแท่งปริมาณใบสั่งตรวจรายเดือน ปีงบ ${fyBE}`}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.l} x2={W - PAD.r} y1={base - ih * f} y2={base - ih * f} className="stroke-slate-200" />
              <text x={PAD.l - 6} y={base - ih * f + 4} textAnchor="end" className="fill-slate-500 text-xs">
                {fmtNum(Math.round(maxY * f))}
              </text>
              <text x={W - PAD.r + 6} y={base - ih * f + 4} className="fill-slate-500 text-xs">
                {Math.round(100 * f)}%
              </text>
            </g>
          ))}
          {months.map((m, i) => {
            let acc = 0;
            return (
              <g key={m.key}>
                {LAB_DEPTS.map((d) => {
                  const v = m.orders[d];
                  if (v <= 0) return null;
                  const top = y(acc + v);
                  const h = y(acc) - top;
                  acc += v;
                  return (
                    <rect key={d} x={xc(i) - bw / 2} y={top} width={bw} height={Math.max(h, 0.5)} className={DEPT_FILL[d]}>
                      <title>{`${fmtThaiMonth(m.key)} ${LAB_DEPT_LABEL[d]} ${fmtNum(v)} ใบ`}</title>
                    </rect>
                  );
                })}
                <text x={xc(i)} y={H - 10} textAnchor="middle" className="fill-slate-600 text-xs">
                  {fmtThaiMonthShort(m.key)}
                </text>
              </g>
            );
          })}
          {path ? <path d={path} fill="none" strokeWidth={2} className="stroke-amber-600" /> : null}
          {points.map((p, i) =>
            p ? (
              <circle key={months[i].key} cx={p.x} cy={p.y} r={3.5} className="fill-amber-600">
                <title>{`${fmtThaiMonth(months[i].key)} OPD ภายใน ${target} นาที ${pctText(within[i])}`}</title>
              </circle>
            ) : null,
          )}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
        {LAB_DEPTS.map((d) => (
          <span key={d} className="inline-flex items-center gap-1">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${DEPT_BG[d]}`} aria-hidden />
            {LAB_DEPT_LABEL[d]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <svg width="24" height="8" aria-hidden>
            <line x1="0" x2="24" y1="4" y2="4" strokeWidth={2} className="stroke-amber-600" />
          </svg>
          % OPD ภายใน {target} นาที
        </span>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs font-medium text-brand-700">ดูข้อมูลเป็นตาราง</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="text-slate-600">
              <tr className="border-b border-brand-100">
                <th scope="col" className="py-1 pr-3 text-left font-medium">เดือน</th>
                {LAB_DEPTS.map((d) => (
                  <th key={d} scope="col" className="py-1 pr-3 text-right font-medium">{d} (ใบ)</th>
                ))}
                <th scope="col" className="py-1 pr-3 text-right font-medium">รวม (ใบ)</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">รายการตรวจ</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">OPD ภายใน {target} นาที</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {months.map((m, i) => (
                <tr key={m.key}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{fmtThaiMonth(m.key)}{m.days === 0 ? " (ไม่มีข้อมูล)" : ""}</th>
                  {LAB_DEPTS.map((d) => (
                    <td key={d} className="py-1 pr-3 text-right tabular-nums">{numText(m.orders[d])}</td>
                  ))}
                  <td className="py-1 pr-3 text-right tabular-nums">{numText(totals[i])}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{numText(m.items)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{pctText(within[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

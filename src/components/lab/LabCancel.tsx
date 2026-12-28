import type { LabDashboard } from "@/lib/lab/types";
import { pct } from "@/lib/lab/stats";
import { Card, EmptyState } from "../ui";
import { fmtThaiMonth } from "../opd/history/historyFormat";
import { numText, pctText, periodLabel } from "./labFormat";

/** Cancelled orders (lab_head_abort) by type per month of the fiscal year, and duplicate-order reasons. */
export function LabCancel({ data }: { data: LabDashboard }) {
  const label = periodLabel(data.period);
  const types = data.abortTypes;
  const ordersOf = (m: (typeof data.months)[number]) => m.orders.OPD + m.orders.IPD + m.orders.ER;
  const totalP = data.abortsPeriod.reduce((n, t) => n + t.orders, 0);
  return (
    <div className="space-y-4">
      <Card title={`ใบสั่งที่ถูกยกเลิก รายเดือน ปีงบ ${data.period.fyBE}`}>
        <p className="mb-2 text-xs text-slate-500">
          ใบสั่งที่ยกเลิก (lab_head_abort) ตามวันที่ยกเลิก แยกเหตุผลที่บันทึก (lab_abort_type) · % = ยกเลิก ÷ (ใบสั่ง + ยกเลิก) ของเดือนนั้น ·
          ใน HOSxP ใบที่ยกเลิกไม่มีแผนก จึงไม่แยก OPD/IPD/ER
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-xs">
            <thead className="text-slate-600">
              <tr className="border-b border-brand-100">
                <th scope="col" className="py-1 pr-3 text-left font-medium">เดือน</th>
                {types.map((t) => (
                  <th key={t.code} scope="col" className="py-1 pr-3 text-right font-medium">{t.name}</th>
                ))}
                <th scope="col" className="py-1 pr-3 text-right font-medium">รวมยกเลิก</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">% ยกเลิก</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {data.months.map((m) => (
                <tr key={m.key}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{fmtThaiMonth(m.key)}{m.days === 0 ? " (ไม่มีข้อมูล)" : ""}</th>
                  {types.map((t) => (
                    <td key={t.code} className="py-1 pr-3 text-right tabular-nums">{numText(m.aborted[String(t.code)] ?? 0)}</td>
                  ))}
                  <td className="py-1 pr-3 text-right tabular-nums">{numText(m.abortedTotal)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{pctText(pct(m.abortedTotal, ordersOf(m) + m.abortedTotal))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="สัดส่วนเหตุผลการยกเลิก">
          <p className="mb-2 text-xs text-slate-500">{label} · ร้อยละของใบสั่งที่ยกเลิกทั้งหมดในช่วงนี้</p>
          {data.abortsPeriod.length === 0 ? (
            <EmptyState message="ไม่มีใบสั่งที่ยกเลิกในช่วงนี้" />
          ) : (
            <ul className="space-y-2">
              {data.abortsPeriod.map((t) => {
                const share = pct(t.orders, totalP) ?? 0;
                return (
                  <li key={t.code}>
                    <div className="flex justify-between text-xs">
                      <span>{t.name}</span>
                      <span className="tabular-nums">
                        {numText(t.orders)} ใบ ({pctText(share)})
                      </span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, share)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title="เหตุผลการสั่งตรวจซ้ำ">
          <p className="mb-2 text-xs text-slate-500">
            {label} · เหตุผลที่แพทย์บันทึกเมื่อระบบเตือนว่าสั่งรายการเดิมซ้ำ (lab_head_reason) ของใบสั่งในช่วงนี้
          </p>
          {data.reasons.length === 0 ? (
            <EmptyState message="ไม่มีการบันทึกเหตุผลสั่งซ้ำในช่วงนี้" />
          ) : (
            <table className="w-full text-xs">
              <thead className="text-slate-600">
                <tr className="border-b border-brand-100">
                  <th scope="col" className="py-1 pr-3 text-left font-medium">เหตุผล</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">ใบสั่ง</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">รายการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {data.reasons.map((r) => (
                  <tr key={r.code}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">{r.name}</th>
                    <td className="py-1 pr-3 text-right tabular-nums">{numText(r.orders)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{numText(r.items)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}

import { LAB_ITEM_ROWS, type LabDashboard } from "@/lib/lab/types";
import { pct } from "@/lib/lab/stats";
import { Card, EmptyState } from "../ui";
import { fmtThaiMonth } from "../opd/history/historyFormat";
import { numText, pctText, periodLabel, SMALL_NOTE, SMALL_TEXT } from "./labFormat";

/** Critical values and abnormal results: monthly (fiscal year) and per test (period). */
export function LabCritical({ data }: { data: LabDashboard }) {
  const label = periodLabel(data.period);
  return (
    <div className="space-y-4">
      <Card title={`ค่าวิกฤตและผลผิดปกติ รายเดือน ปีงบ ${data.period.fyBE}`}>
        <p className="mb-2 text-xs text-slate-500">
          นับเป็นรายการตรวจ (lab_order) ตามวันที่สั่ง · ค่าวิกฤต = critical_result = Y · ผิดปกติ = abnormal_result = Y · % ผิดปกติ = ผิดปกติ ÷
          รายการที่มีผลแล้ว (เครื่องหมายมาจาก HOSxP/LIS: บางรายการ เช่น UA ไม่ได้ตั้งค่าช่วงปกติ จึงไม่ถูกทำเครื่องหมาย)
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-xs">
            <thead className="text-slate-600">
              <tr className="border-b border-brand-100">
                <th scope="col" className="py-1 pr-3 text-left font-medium">เดือน</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">ค่าวิกฤต</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">ผิดปกติ</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">รายการที่มีผล</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">% ผิดปกติ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {data.months.map((m) => (
                <tr key={m.key}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{fmtThaiMonth(m.key)}{m.days === 0 ? " (ไม่มีข้อมูล)" : ""}</th>
                  <td className="py-1 pr-3 text-right tabular-nums text-red-700">{numText(m.critical)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{numText(m.abnormal)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{numText(m.resulted)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{pctText(pct(m.abnormal, m.resulted))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="ค่าวิกฤตและผลผิดปกติ แยกรายการตรวจ">
        <p className="mb-2 text-xs text-slate-500">
          {label} · {LAB_ITEM_ROWS} รายการแรก เรียงตามค่าวิกฤตมากไปน้อย แล้วตามผลผิดปกติ (เฉพาะรายการที่มีค่าวิกฤตหรือผิดปกติ)
        </p>
        {data.itemsPeriod.length === 0 ? (
          <EmptyState message="ไม่มีค่าวิกฤตหรือผลผิดปกติในช่วงนี้" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-xs">
                <thead className="text-slate-600">
                  <tr className="border-b border-brand-100">
                    <th scope="col" className="py-1 pr-3 text-left font-medium">รายการตรวจ</th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">ค่าวิกฤต</th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">ผิดปกติ</th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">มีผล</th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">% ผิดปกติ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-100">
                  {data.itemsPeriod.map((r) => (
                    <tr key={r.code}>
                      <th scope="row" className="py-1 pr-3 text-left font-normal">{r.name}</th>
                      <td className="py-1 pr-3 text-right tabular-nums text-red-700">{r.critical === null ? SMALL_TEXT : numText(r.critical)}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{r.abnormal === null ? SMALL_TEXT : numText(r.abnormal)}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{numText(r.resulted)}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{r.abnormal === null ? SMALL_TEXT : pctText(r.abnormalPct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">{SMALL_NOTE}</p>
          </>
        )}
      </Card>
    </div>
  );
}

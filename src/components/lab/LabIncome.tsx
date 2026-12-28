import type { LabDashboard } from "@/lib/lab/types";
import { pct } from "@/lib/lab/stats";
import { Card, EmptyState } from "../ui";
import { fmtThaiMonth } from "../opd/history/historyFormat";
import { LabIncomeChart } from "./LabIncomeChart";
import { bahtText, numText, pctText, periodLabel } from "./labFormat";

/** Lab income (opitemrece income 07): monthly OPD / IPD (fiscal year) and by scheme (period). */
export function LabIncome({ data }: { data: LabDashboard }) {
  const label = periodLabel(data.period);
  const months = data.months;
  const totals = months.map((m) => m.incomeOpd + m.incomeIpd);
  const inc = data.income;
  return (
    <div className="space-y-4">
      <Card title={`รายได้ค่าตรวจทางห้องปฏิบัติการ รายเดือน ปีงบ ${data.period.fyBE}`}>
        <p className="mb-2 text-xs text-slate-500">
          ผลรวม sum_price ของรายการค่าใช้จ่าย (opitemrece) หมวดรายได้ 07 “ค่าตรวจวินิจฉัยทางเทคนิคการแพทย์และพยาธิวิทยา” ตามวันที่คิดค่าใช้จ่าย
          (rxdate) · ผู้ป่วยใน = รายการที่มี AN · เป็นมูลค่าตามราคาที่บันทึก ไม่ใช่ยอดที่เรียกเก็บได้จริง
        </p>
        <LabIncomeChart months={months} fyBE={data.period.fyBE} />
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-brand-500" aria-hidden /> ผู้ป่วยนอก
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-sky-500" aria-hidden /> ผู้ป่วยใน
          </span>
        </div>
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-medium text-brand-700">ดูข้อมูลเป็นตาราง</summary>
          <table className="mt-2 w-full text-xs">
            <thead className="text-slate-600">
              <tr className="border-b border-brand-100">
                <th scope="col" className="py-1 pr-3 text-left font-medium">เดือน</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">ผู้ป่วยนอก (บาท)</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">ผู้ป่วยใน (บาท)</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">รวม (บาท)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {months.map((m, i) => (
                <tr key={m.key}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{fmtThaiMonth(m.key)}{m.days === 0 ? " (ไม่มีข้อมูล)" : ""}</th>
                  <td className="py-1 pr-3 text-right tabular-nums">{bahtText(m.incomeOpd)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{bahtText(m.incomeIpd)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{bahtText(totals[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </Card>
      <Card title="รายได้แยกตามสิทธิการรักษา">
        <p className="mb-2 text-xs text-slate-500">{label} · กลุ่มสิทธิจากรหัส สปสช. (pttype.hipdata_code) ของสิทธิที่บันทึกในรายการ เหมือนหน้า KPI (:82)</p>
        {inc.groups.length === 0 ? (
          <EmptyState message="ไม่มีรายได้ในช่วงนี้" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-xs">
              <thead className="text-slate-600">
                <tr className="border-b border-brand-100">
                  <th scope="col" className="py-1 pr-3 text-left font-medium">สิทธิ</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">ผู้ป่วยนอก (บาท)</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">ผู้ป่วยใน (บาท)</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">รวม (บาท)</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">สัดส่วน</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">รายการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {inc.groups.map((g) => (
                  <tr key={g.code}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">{g.name}</th>
                    <td className="py-1 pr-3 text-right tabular-nums">{bahtText(g.opd)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{bahtText(g.ipd)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{bahtText(g.total)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{pctText(pct(g.total, inc.total))}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{numText(g.items)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-brand-100 font-medium">
                  <th scope="row" className="py-1 pr-3 text-left">รวม</th>
                  <td className="py-1 pr-3 text-right tabular-nums">{bahtText(inc.opd)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{bahtText(inc.ipd)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{bahtText(inc.total)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">100%</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{numText(inc.groups.reduce((n, g) => n + g.items, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

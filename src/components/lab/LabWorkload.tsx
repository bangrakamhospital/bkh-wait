import { LAB_DEPTS, LAB_DEPT_LABEL, LAB_TAT_TARGET_MIN, type LabDashboard, type LabHeatmap, type LabTatRow } from "@/lib/lab/types";
import { Card, EmptyState } from "../ui";
import { fmtNum } from "../format";
import { WEEKDAY_NAMES } from "../opd/history/historyFormat";
import { LabVolumeChart } from "./LabVolumeChart";
import { minText, numText, pctText, periodLabel, SMALL_NOTE, SMALL_TEXT } from "./labFormat";

const HEAT = ["bg-brand-50", "bg-brand-100", "bg-brand-200", "bg-brand-300", "bg-brand-400", "bg-brand-500", "bg-brand-600", "bg-brand-700"];

function heatClass(v: number, max: number): string {
  if (v <= 0 || max <= 0) return "bg-slate-100";
  return HEAT[Math.min(HEAT.length - 1, Math.floor((v / max) * HEAT.length))];
}

function Heatmap({ heatmap, label }: { heatmap: LabHeatmap; label: string }) {
  const hours = Array.from({ length: 24 }, (_, h) => h);
  if (heatmap.days.every((d) => d === 0)) return <EmptyState message="ไม่มีข้อมูลในช่วงนี้" />;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0.5 text-xs">
          <caption className="sr-only">จำนวนใบสั่งที่รับสิ่งส่งตรวจเฉลี่ยต่อชั่วโมง แยกวันในสัปดาห์ {label}</caption>
          <thead>
            <tr>
              <th scope="col" className="w-20 text-left font-medium text-slate-600">วัน \ ชม.</th>
              {hours.map((h) => (
                <th key={h} scope="col" className="text-center font-normal text-slate-500">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {heatmap.avg.map((row, w) => (
              <tr key={w}>
                <th scope="row" className="text-left font-normal text-slate-600">
                  {WEEKDAY_NAMES[w + 1]} <span className="text-slate-400">({heatmap.days[w]})</span>
                </th>
                {row.map((v, h) => (
                  <td
                    key={h}
                    className={`h-6 rounded-sm text-center ${heatClass(v, heatmap.max)} ${v / heatmap.max > 0.6 ? "text-white" : "text-slate-700"}`}
                    title={`${WEEKDAY_NAMES[w + 1]} ${h}:00-${h}:59 เฉลี่ย ${fmtNum(v)} ใบ/ชม. (${heatmap.days[w]} วัน)`}
                  >
                    {v >= 1 ? Math.round(v) : ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        ตัวเลขในช่อง = ใบสั่งเฉลี่ยต่อชั่วโมง (ปัดเศษ ช่องว่าง = น้อยกว่า 1) · วงเล็บหลังชื่อวัน = จำนวนวันที่นำมาเฉลี่ย · สีเข้ม = งานมาก
      </p>
    </>
  );
}

function TatTable({ rows }: { rows: LabTatRow[] }) {
  if (rows.length === 0) return <EmptyState message="ไม่มีใบสั่งที่วัดเวลาได้ในช่วงนี้" />;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-xs">
          <thead className="text-slate-600">
            <tr className="border-b border-brand-100">
              <th scope="col" className="py-1 pr-3 text-left font-medium">กลุ่มการตรวจ</th>
              <th scope="col" className="py-1 pr-3 text-left font-medium">แผนก</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">ใบสั่ง</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">วัดได้</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">มัธยฐาน (นาที)</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">P90 (นาที)</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">เป้าหมาย (นาที)</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">% ภายในเป้า</th>
              <th scope="col" className="py-1 pr-3 text-right font-medium">ตัดออก</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-100">
            {rows.map((r, i) => (
              <tr key={`${r.group}-${r.dept}`} className={i > 0 && rows[i - 1].group !== r.group ? "border-t-2 border-brand-100" : ""}>
                <th scope="row" className="py-1 pr-3 text-left font-normal">{i === 0 || rows[i - 1].group !== r.group ? r.label : ""}</th>
                <td className="py-1 pr-3">{r.dept}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{numText(r.eligible)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{r.suppressed ? SMALL_TEXT : numText(r.n)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{r.suppressed ? SMALL_TEXT : minText(r.median)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{r.suppressed ? SMALL_TEXT : minText(r.p90)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{r.target}</td>
                <td
                  className={`py-1 pr-3 text-right tabular-nums ${
                    r.withinPct === null ? "" : r.withinPct >= 80 ? "text-emerald-700" : r.withinPct >= 60 ? "text-amber-700" : "text-red-700"
                  }`}
                >
                  {r.suppressed ? SMALL_TEXT : pctText(r.withinPct)}
                </td>
                <td className="py-1 pr-3 text-right tabular-nums">{numText(r.dropped)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-500">
        <li>เวลา = รับสิ่งส่งตรวจ (receive) → ยืนยันรายงานผล (report, confirm_report = Y) ต่อใบสั่ง เฉพาะฟอร์มประจำ · ใบสั่งที่มีหลายกลุ่มนับในทุกกลุ่มที่มี</li>
        <li>
          ใบสั่ง = ใบสั่งของฟอร์มประจำในกลุ่ม · วัดได้ = มีเวลารับและยืนยันผลแล้ว · ตัดออก = รายงานก่อนรับเกิน 60 นาที หรือนานเกิน 24 ชม. (ข้อมูลผิดพลาด)
        </li>
        <li>
          เป้าหมาย: OPD {LAB_TAT_TARGET_MIN.OPD} นาที (เป้าของโรงพยาบาล) · IPD {LAB_TAT_TARGET_MIN.IPD} และ ER {LAB_TAT_TARGET_MIN.ER} นาที เป็นค่าตั้งต้น
          รอห้องปฏิบัติการยืนยัน
        </li>
        <li>{SMALL_NOTE}</li>
      </ul>
    </>
  );
}

export function LabWorkload({ data }: { data: LabDashboard }) {
  const label = periodLabel(data.period);
  return (
    <div className="space-y-4">
      <LabVolumeChart months={data.months} fyBE={data.period.fyBE} />
      <Card title="ช่วงเวลาที่มีงานรับสิ่งส่งตรวจ (ชั่วโมง × วันในสัปดาห์)">
        <p className="mb-2 text-xs text-slate-500">
          {label} · ใบสั่งเฉลี่ยต่อชั่วโมง ตามเวลารับสิ่งส่งตรวจ (receive_time) ของใบสั่งที่รับในวันที่สั่ง ทุกแผนก
        </p>
        <Heatmap heatmap={data.heatmap} label={label} />
      </Card>
      <Card title="ระยะเวลารายงานผล (TAT) แยกกลุ่มการตรวจ">
        <p className="mb-2 text-xs text-slate-500">{label} · มัธยฐาน, เปอร์เซ็นไทล์ที่ 90 และ % ที่รายงานผลภายในเป้าหมาย</p>
        <TatTable rows={data.tat} />
      </Card>
      <Card title="ปริมาณใบสั่งแยกฟอร์ม">
        <p className="mb-2 text-xs text-slate-500">{label} · ใบสั่งตามฟอร์มของ HOSxP (lab_head.form_id) และแผนก</p>
        {data.forms.length === 0 ? (
          <EmptyState message="ไม่มีข้อมูลในช่วงนี้" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-xs">
              <thead className="text-slate-600">
                <tr className="border-b border-brand-100">
                  <th scope="col" className="py-1 pr-3 text-left font-medium">ฟอร์ม</th>
                  {LAB_DEPTS.map((d) => (
                    <th key={d} scope="col" className="py-1 pr-3 text-right font-medium" title={LAB_DEPT_LABEL[d]}>
                      {d} (ใบ)
                    </th>
                  ))}
                  <th scope="col" className="py-1 pr-3 text-right font-medium">รวม (ใบ)</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">รายการตรวจ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {data.forms.map((f) => (
                  <tr key={f.formId}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">{f.name}</th>
                    {LAB_DEPTS.map((d) => (
                      <td key={d} className="py-1 pr-3 text-right tabular-nums">{numText(f.orders[d])}</td>
                    ))}
                    <td className="py-1 pr-3 text-right tabular-nums">{numText(f.total)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{numText(f.items)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

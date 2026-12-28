import type { ReactNode } from "react";
import { LAB_TAT_TARGET_MIN, type LabDashboard, type LabKpis } from "@/lib/lab/types";
import { toneText } from "../ui";
import type { Tone } from "../format";
import { fyLabel, minText, numText, pctText, periodLabel } from "./labFormat";

export function KpiCard({
  label,
  value,
  unit,
  fy,
  definition,
  tone = "brand",
}: {
  label: string;
  value: string;
  unit?: string;
  fy: ReactNode;
  definition: string;
  tone?: Tone;
}) {
  return (
    <div className="flex flex-col rounded-lg border border-brand-100 bg-surface p-4 shadow-sm">
      <div className="text-sm text-slate-600">{label}</div>
      <p className="mt-0.5 text-xs text-slate-500">{definition}</p>
      <div className={`mt-2 text-2xl font-bold ${toneText[tone]}`}>
        {value}
        {unit && value !== "-" ? <span className="ml-1 text-xs font-normal text-slate-500">{unit}</span> : null}
      </div>
      <div className="mt-1 text-xs text-slate-600">{fy}</div>
    </div>
  );
}

const withinTone = (v: number | null): Tone => (v === null ? "slate" : v >= 80 ? "green" : v >= 60 ? "amber" : "red");

export function LabOverview({ data }: { data: LabDashboard }) {
  const p: LabKpis = data.kpis.period;
  const f: LabKpis = data.kpis.fy;
  const fy = fyLabel(data.period);
  const target = LAB_TAT_TARGET_MIN.OPD;
  return (
    <section className="space-y-3" aria-label="ตัวชี้วัดภาพรวม">
      <p className="text-xs text-slate-600">
        ตัวเลขใหญ่ = {periodLabel(data.period)} ({numText(p.days)} วันที่มีข้อมูล) · บรรทัดล่าง = {fy} ({numText(f.days)} วัน)
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          label="จำนวนใบสั่งตรวจ"
          definition="ใบสั่ง (lab_head) ตามวันที่สั่ง ที่มีรายการตรวจอย่างน้อย 1 รายการ ไม่นับใบแม่ (master) ที่ไม่มีรายการ"
          value={numText(p.orders)}
          unit="ใบ"
          fy={`${fy}: ${numText(f.orders)} ใบ`}
        />
        <KpiCard
          label="จำนวนรายการตรวจ"
          definition="แถวรายการตรวจ (lab_order) ของใบสั่งข้างต้น ชุดตรวจนับทุกแถวย่อย (เช่น CBC ~35 แถว)"
          value={numText(p.items)}
          unit="รายการ"
          fy={`${fy}: ${numText(f.items)} รายการ`}
        />
        <KpiCard
          label={`รายงานผล OPD ภายใน ${target} นาที`}
          definition={`ใบสั่ง OPD ของฟอร์มประจำ ที่ยืนยันผลแล้ว: รับสิ่งส่งตรวจ → ยืนยันรายงานผล ไม่เกิน ${target} นาที ÷ ใบสั่งที่วัดเวลาได้`}
          value={pctText(p.opdWithinPct)}
          tone={withinTone(p.opdWithinPct)}
          fy={`${fy}: ${pctText(f.opdWithinPct)} · วัดได้ ${numText(p.opdN)} ใบ (ช่วงที่เลือก)`}
        />
        <KpiCard
          label="ใบสั่งที่ถูกยกเลิก"
          definition="ใบสั่งที่ยกเลิก (lab_head_abort) ตามวันที่ยกเลิก ÷ (ใบสั่ง + ใบสั่งที่ยกเลิก)"
          value={pctText(p.abortPct)}
          tone="slate"
          fy={`${numText(p.aborted)} ใบ · ${fy}: ${pctText(f.abortPct)} (${numText(f.aborted)} ใบ)`}
        />
        <KpiCard
          label="มัธยฐานเวลา รับ→รายงานผล OPD"
          definition="มัธยฐาน (นาที) ของใบสั่ง OPD ฟอร์มประจำที่ยืนยันผลแล้ว ใช้มัธยฐานเพราะค่าเฉลี่ยถูกค่าผิดปกติดึง"
          value={minText(p.medianMin.OPD)}
          unit="นาที"
          fy={`${fy}: ${minText(f.medianMin.OPD)} นาที`}
        />
        <KpiCard
          label="มัธยฐานเวลา รับ→รายงานผล IPD"
          definition="เหมือน OPD แต่เป็นใบสั่งของผู้ป่วยใน (department = IPD ที่ไม่ได้สั่งจากห้องฉุกเฉิน)"
          value={minText(p.medianMin.IPD)}
          unit="นาที"
          fy={`${fy}: ${minText(f.medianMin.IPD)} นาที`}
        />
        <KpiCard
          label="มัธยฐานเวลา รับ→รายงานผล ER"
          definition="ใบสั่งที่สั่งจากห้องฉุกเฉิน (order_department 011) ทั้งผู้ป่วยนอกและผู้ป่วยใน"
          value={minText(p.medianMin.ER)}
          unit="นาที"
          fy={`${fy}: ${minText(f.medianMin.ER)} นาที`}
        />
        <KpiCard
          label="ค่าวิกฤต"
          definition="รายการตรวจที่ HOSxP/LIS ทำเครื่องหมายค่าวิกฤต (critical_result = Y) ตามวันที่สั่ง"
          value={numText(p.critical)}
          unit="รายการ"
          tone="red"
          fy={`${fy}: ${numText(f.critical)} รายการ`}
        />
        <KpiCard
          label="ผลผิดปกติ"
          definition="รายการที่ทำเครื่องหมายผิดปกติ (abnormal_result = Y) ÷ รายการที่มีผลแล้ว"
          value={pctText(p.abnormalPct)}
          tone="amber"
          fy={`${numText(p.abnormal)} รายการ · ${fy}: ${pctText(f.abnormalPct)}`}
        />
      </div>
      <p className="text-xs text-slate-500">
        ฟอร์มประจำ = 01 HEMATOLOGY, 02 MICROSCOPY, 03 CHEMISTRY, 04 BLOOD BANK, 05 IMMUNOLOGY, LAB ANC (ไม่รวม LAB ภายนอก, LAB รายงานผลเอง,
        จุลชีววิทยา, พยาธิวิทยา, SPECIAL TEST) · เวลารายงานก่อนเวลารับไม่เกิน 60 นาที (นาฬิกาเครื่องต่างกัน) นับเป็น 0 นาที ·
        ต่ำกว่านั้นหรือเกิน 24 ชั่วโมงไม่นำมาคิด
      </p>
    </section>
  );
}

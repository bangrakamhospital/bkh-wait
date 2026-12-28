import type { LabDashboard } from "@/lib/lab/types";
import { fmtDateTime } from "../format";
import { fmtThaiDate } from "../opd/history/historyFormat";
import { LabCancel } from "./LabCancel";
import { LabCritical } from "./LabCritical";
import { LabFilter } from "./LabFilter";
import { LabIncome } from "./LabIncome";
import { LabOverview } from "./LabOverview";
import { LabQuality } from "./LabQuality";
import { LabTabs } from "./LabTabs";
import { LabWorkload } from "./LabWorkload";

/** The whole /lab page below its title: filter, tabs, the active section. */
export function LabView({ data, basePath = "/lab", canEnter = false }: { data: LabDashboard; basePath?: string; canEnter?: boolean }) {
  return (
    <>
      <LabFilter period={data.period} tab={data.tab} minDate={data.minDate} maxDate={data.maxDate} basePath={basePath} />
      <LabTabs active={data.tab} period={data.period} basePath={basePath} />
      {data.tab === "overview" ? <LabOverview data={data} /> : null}
      {data.tab === "tat" ? <LabWorkload data={data} /> : null}
      {data.tab === "cancel" ? <LabCancel data={data} /> : null}
      {data.tab === "critical" ? <LabCritical data={data} /> : null}
      {data.tab === "income" ? <LabIncome data={data} /> : null}
      {data.tab === "quality" ? <LabQuality data={data} canEnter={canEnter} /> : null}
      {data.tab === "quality" ? (
        <p className="text-xs text-slate-500">ข้อมูล IQC/EQA กรอกโดยห้องปฏิบัติการ (ไม่ได้มาจาก HOSxP) · แสดงเฉพาะค่าสรุป ไม่มีข้อมูลผู้ป่วย</p>
      ) : (
        <p className="text-xs text-slate-500">
          ข้อมูลจาก HOSxP สรุปรายวัน (ไม่รวมวันนี้) มีข้อมูลตั้งแต่ {fmtThaiDate(data.minDate)} ถึง {fmtThaiDate(data.maxDate)}
          {data.computedAt ? ` · ปรับปรุงล่าสุด ${fmtDateTime(data.computedAt)}` : ""} · วันที่ผ่านมาไม่เกิน 3 วันอาจเปลี่ยนเล็กน้อย (ผลที่ยืนยันภายหลัง)
          · แสดงเฉพาะค่าสรุป ไม่มีข้อมูลระบุตัวผู้ป่วย
        </p>
      )}
    </>
  );
}

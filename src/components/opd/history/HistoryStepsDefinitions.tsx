import { NO_LAB_TOTAL_LABEL, SERVICE_STEPS } from "@/lib/opd/history-types";
import { NO_LAB_MEANING, OFFSITE_HISTORY_NOTE } from "./historyFormat";

// Start -> end of each step, same order as SERVICE_STEPS.
const RANGES = [
  "ลงทะเบียน → เริ่มซักประวัติ",
  "เริ่มซักประวัติ → จบซักประวัติ",
  "จบซักประวัติ → แพทย์เริ่มตรวจ",
  "แพทย์เริ่มตรวจ → จบตรวจ (ครั้งแรก)",
  "จบตรวจครั้งแรก → จ่ายยา",
] as const;

/** Plain-Thai definitions of the six-line summary. */
export function HistoryStepsDefinitions() {
  return (
    <section aria-label="วิธีนับเวลาแต่ละขั้นตอน" className="rounded-lg border border-brand-100 bg-surface p-4 text-xs text-slate-700">
      <h2 className="mb-1 text-sm font-semibold text-slate-800">วิธีนับเวลาแต่ละขั้นตอน</h2>
      <ol className="space-y-0.5">
        {SERVICE_STEPS.map((step, i) => (
          <li key={step.key}>
            {i + 1}. {RANGES[i]}
          </li>
        ))}
      </ol>
      <ul className="mt-2 list-disc space-y-0.5 pl-5">
        <li>ใช้เวลาที่บันทึกในระบบ HOSxP ทั้งหมด</li>
        <li>{OFFSITE_HISTORY_NOTE}</li>
        <li>นับเฉพาะผู้ป่วยที่มีเวลาครบทุกขั้นตอน เรียงลำดับถูกต้อง และไม่มีขั้นตอนใดเกิน 8 ชั่วโมง</li>
        <li>ไม่นับผู้ป่วยที่ไม่ได้รับยา และผู้ป่วยที่รับยาช้าเกิน 8 ชั่วโมงหลังตรวจ</li>
        <li>ขั้นที่ 1 รวมสิ่งที่เกิดก่อนซักประวัติ เช่น การเจาะเลือดหรือตรวจแล็บก่อน (ถ้ามี)</li>
        <li>
          &quot;{NO_LAB_TOTAL_LABEL}&quot; คือเวลารวมเฉลี่ย (ลงทะเบียน → จ่ายยา) ของผู้ป่วยชุดเดียวกับ &quot;รวม&quot; เฉพาะรายที่ไม่มีแลป:{" "}
          {NO_LAB_MEANING} (ไม่มีรายการสั่งตรวจแลปใน HOSxP ของครั้งนั้นเลย ไม่ว่าสั่งจากแผนกใดหรือเวลาใด)
          ใช้ดูว่าเวลารวมยาวขึ้นเพราะการรอผลแลปมากน้อยเพียงใด
        </li>
        <li>ถ้าผู้ป่วยพบแพทย์อีกครั้งก่อนรับยา เวลาหลังตรวจครั้งแรกจะนับอยู่ในขั้นที่ 5</li>
        <li>&quot;ตรวจ&quot; คือเวลาเปิดถึงปิดหน้าจอตรวจของแพทย์ที่บันทึกไว้ อาจต่างจากเวลาที่อยู่กับผู้ป่วยจริง</li>
      </ul>
    </section>
  );
}

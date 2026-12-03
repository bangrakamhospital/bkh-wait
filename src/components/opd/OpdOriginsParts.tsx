import type { LiveOrigin, LiveOrigins } from "@/lib/opd/origin-types";
import { LONG_WAIT_HOURS, type LiveRow } from "./OpdOriginsTable";
import { originKey, originLabel } from "./originFormat";

/** Pieces shared by the staff-only live origin section and the per-room dialog. */

export function isLiveOrigins(d: unknown): d is LiveOrigins {
  return typeof d === "object" && d !== null && Array.isArray((d as { origins?: unknown }).origins);
}

export const toRow = (o: LiveOrigin): LiveRow => ({
  key: `${o.clinicCode}|${originKey(o.originCode)}`,
  label: originLabel(o.originName, o.originCode),
  totals: o,
  approx: false,
});

export function LiveOriginsNotes() {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
      <li>เรียงแผนกต้นทางที่มีผู้รอเกิน {LONG_WAIT_HOURS} ชม. มากสุดก่อน แล้วตามด้วยจำนวนผู้รอ</li>
      <li>เวลารอสองช่วงเริ่มนับคนละจุด จึงไม่ควรนำมาบวกกัน</li>
      <li>
        รอซักประวัตินับจากเวลาลงทะเบียน ถ้าเปิด visit ล่วงหน้าเพื่อไปให้บริการนอกสถานที่ ต้องบันทึกใน HOSxP ว่าเป็นนอกสถานที่ตั้งแต่เปิด visit ไม่เช่นนั้นจะถูกนับเป็นผู้รอ
      </li>
      <li>ผู้ที่บันทึกว่ารับบริการนอกสถานที่ จะไม่นับในเวลารอและไม่นับเป็นผู้พบแพทย์ในตารางนี้</li>
      <li>รอพบแพทย์นับจากเวลาซักประวัติ ถ้าไม่มีเวลาซักประวัติจะนับจากเวลาลงทะเบียน</li>
      <li>ออกจากคิวโดยไม่มีบันทึกพบแพทย์ ไม่จำเป็นต้องเป็นความผิดพลาด ควรสอบถามคลินิกก่อนสรุป</li>
      <li>ไม่นับ visit ที่ลงทะเบียนเกิน 8 ชม. เป็นผู้รอ เช่นเดียวกับตารางด้านบน</li>
      <li>แผนกต้นทางคือข้อมูลใน HOSxP ณ เวลาซิงก์ และอาจเปลี่ยนได้</li>
    </ul>
  );
}

"use client";

import { useState, type ReactNode } from "react";

/**
 * Supplementary part (the older definitions, NOT the province's standard query). Native <details>, closed by default; open from the start (and whenever a clinic
 * gets selected) so the clinic links of the old report do not hide their result.
 * Charts inside measure their width with ResizeObserver, which fires on opening.
 */
export function HistoryDetails({ initiallyOpen, children }: { initiallyOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [prevInitial, setPrevInitial] = useState(initiallyOpen);
  if (initiallyOpen !== prevInitial) {
    setPrevInitial(initiallyOpen);
    if (initiallyOpen) setOpen(true);
  }

  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-lg border border-brand-100 bg-surface shadow-sm"
    >
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-brand-700">
        ส่วนเสริม: กราฟและรายงานตามนิยามเดิมของระบบ (ไม่ใช่ query มาตรฐาน)
        <span className="ml-2 text-xs font-normal text-slate-500">ทั้งวัน ทุกกลุ่มผู้ป่วย ไม่ขึ้นกับตัวกรอง</span>
      </summary>
      <div className="space-y-4 border-t border-brand-100 p-4">
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          ส่วนนี้<span className="font-semibold">ไม่ใช่ query มาตรฐานจังหวัด</span> ใช้นิยามเดิมของระบบ: เฉพาะผู้ที่พบแพทย์ที่ห้องตรวจ
          (ไม่รวม ER และนอกสถานที่) แยกตามห้องตรวจที่พบแพทย์ ตัดค่าติดลบหรือเกิน 480 นาที และมีค่ามัธยฐาน ลงทะเบียน → พบแพทย์
          ซึ่งมาตรฐานไม่มี ตัวเลขจึงไม่ตรงกับตารางด้านบน ห้ามนำมาเทียบหรือบวกกัน และไม่ขึ้นกับตัวกรอง (แสดงทั้งวัน ทุกกลุ่ม)
        </p>
        {children}
      </div>
    </details>
  );
}

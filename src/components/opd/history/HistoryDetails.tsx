"use client";

import { useState, type ReactNode } from "react";

/**
 * Native <details>, closed by default; open from the start (and whenever a clinic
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
        ดูรายละเอียดเพิ่มเติม (กราฟและรายงานเดิม)
        <span className="ml-2 text-xs font-normal text-slate-500">ทั้งวัน ทุกกลุ่มผู้ป่วย ไม่ขึ้นกับตัวกรอง</span>
      </summary>
      <div className="space-y-4 border-t border-brand-100 p-4">
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          ตัวเลขในส่วนนี้นับจากผู้ป่วยคนละกลุ่มกับตารางสรุป 6 ขั้นตอนด้านบน (ซักประวัติ → พบแพทย์ และ พบแพทย์ → รับยา นับแยกกัน)
          จึงไม่ตรงกับตารางสรุปและไม่ควรนำมาบวกกัน และไม่ขึ้นกับตัวกรองช่วงที่มาลงทะเบียนและกลุ่มผู้ป่วย (แสดงทั้งวัน ทุกกลุ่ม)
        </p>
        {children}
      </div>
    </details>
  );
}

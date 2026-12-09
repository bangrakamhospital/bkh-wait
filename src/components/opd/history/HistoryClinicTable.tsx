"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { HistoryClinic, HistorySegment } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { Card, EmptyState, buttonGhostClass } from "../../ui";
import { ChangeText, StatValue } from "./HistoryParts";
import { SUPPRESSED_NOTE, nOfBaseText, sortClinics, type ClinicSortKey } from "./historyFormat";

type Totals = Omit<HistoryClinic, "clinicCode" | "clinicName">;

const cell = "py-2 pr-3 text-right tabular-nums";
const groupHead = "border-b border-brand-100 px-2 pb-1 text-center font-medium";

function SegmentCells({ s, change, strong }: { s: HistorySegment; change: HistoryClinic["screenToDoctorChange"]; strong?: boolean }) {
  return (
    <>
      <td className={`${cell} text-sm ${strong ? "font-bold" : "font-semibold"} text-brand-700`}>
        <StatValue segment={s} stat="avgMinutes" />
      </td>
      <td className={`${cell} text-xs`}>
        <ChangeText change={change} />
      </td>
      <td className={cell}>
        <StatValue segment={s} stat="medianMinutes" />
      </td>
      <td className={cell}>
        <StatValue segment={s} stat="p90Minutes" />
      </td>
      <td className={`${cell} text-slate-500`}>{nOfBaseText(s)}</td>
    </>
  );
}

function SortButton({ k, sortKey, dir, onSort, children }: { k: ClinicSortKey; sortKey: ClinicSortKey; dir: "desc" | "asc"; onSort: (k: ClinicSortKey) => void; children: string }) {
  const Icon = sortKey === k ? (dir === "desc" ? ArrowDown : ArrowUp) : ArrowUpDown;
  return (
    <button type="button" onClick={() => onSort(k)} className="inline-flex items-center gap-1 font-medium hover:text-brand-700">
      {children}
      <Icon size={12} aria-hidden />
    </button>
  );
}

/** Clinic table for finding where to improve; sorted by slowest screening -> doctor average. */
export function HistoryClinicTable({
  clinics,
  totals,
  baseQuery,
  selectedCode,
}: {
  clinics: HistoryClinic[];
  totals: Totals;
  /** Period URL parameters and the steps filter, without clinic, e.g. "mode=month&month=2026-11&shift=am". */
  baseQuery: string;
  selectedCode: string | null;
}) {
  const [sortKey, setSortKey] = useState<ClinicSortKey>("screen");
  const [dir, setDir] = useState<"desc" | "asc">("desc");

  const sorted = sortClinics(clinics, sortKey, dir);
  const hrefFor = (code: string | null) => {
    const q = new URLSearchParams(baseQuery);
    if (code) q.set("clinic", code);
    const s = q.toString();
    return s ? `/opd/history?${s}` : "/opd/history";
  };
  const toggle = (k: ClinicSortKey) => {
    if (k === sortKey) setDir(dir === "desc" ? "asc" : "desc");
    else {
      setSortKey(k);
      setDir("desc");
    }
  };
  const ariaSort = (k: ClinicSortKey): "ascending" | "descending" | "none" =>
    sortKey === k ? (dir === "desc" ? "descending" : "ascending") : "none";

  return (
    <Card
      title="เวลารอแยกตามแผนก (เรียงจากรอนานที่สุด)"
      action={
        selectedCode ? (
          <Link href={hrefFor(null)} className={buttonGhostClass}>
            ล้างการเลือกแผนก
          </Link>
        ) : null
      }
    >
      {clinics.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลแผนกในช่วงนี้" />
      ) : (
        <>
          <p className="mb-2 text-xs text-slate-600">
            คลิกชื่อแผนกเพื่อดูกราฟแนวโน้ม วันในสัปดาห์ และรายชั่วโมงของแผนกนั้น · เวลาเป็นนาที
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-xs">
              <caption className="sr-only">เวลารอเฉลี่ยแยกตามแผนก</caption>
              <thead className="text-slate-600">
                <tr>
                  <th rowSpan={2} className="pb-1 pr-3 text-left font-medium align-bottom">
                    แผนก
                  </th>
                  <th rowSpan={2} aria-sort={ariaSort("seen")} className="pb-1 pr-3 text-right font-medium align-bottom">
                    <SortButton k="seen" sortKey={sortKey} dir={dir} onSort={toggle}>พบแพทย์ (ราย)</SortButton>
                  </th>
                  <th colSpan={5} className={groupHead}>
                    ซักประวัติ → พบแพทย์
                  </th>
                  <th colSpan={5} className={groupHead}>
                    พบแพทย์ → รับยา
                  </th>
                </tr>
                <tr className="border-b border-brand-100">
                  <th scope="col" aria-sort={ariaSort("screen")} className="py-1 pr-3 text-right">
                    <SortButton k="screen" sortKey={sortKey} dir={dir} onSort={toggle}>เฉลี่ย</SortButton>
                  </th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">เทียบช่วงก่อน</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">มัธยฐาน</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">P90</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">วัดได้/ควรมี</th>
                  <th scope="col" aria-sort={ariaSort("rx")} className="py-1 pr-3 text-right">
                    <SortButton k="rx" sortKey={sortKey} dir={dir} onSort={toggle}>เฉลี่ย</SortButton>
                  </th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">เทียบช่วงก่อน</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">มัธยฐาน</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">P90</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">วัดได้/ควรมี</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {sorted.map((c) => {
                  const selected = c.clinicCode === selectedCode;
                  return (
                    <tr key={c.clinicCode} className={selected ? "bg-brand-50" : undefined}>
                      <th scope="row" className="py-2 pr-3 text-left font-medium">
                        <Link
                          href={hrefFor(c.clinicCode)}
                          scroll={false}
                          aria-current={selected ? "true" : undefined}
                          className="text-brand-700 underline-offset-2 hover:underline"
                        >
                          {c.clinicName}
                        </Link>
                      </th>
                      <td className={cell}>{fmtNum(c.seen)}</td>
                      <SegmentCells s={c.screenToDoctor} change={c.screenToDoctorChange} />
                      <SegmentCells s={c.doctorToRx} change={c.doctorToRxChange} />
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-brand-200 font-semibold">
                  <th scope="row" className="py-2 pr-3 text-left">
                    รวมทุกแผนก
                  </th>
                  <td className={cell}>{fmtNum(totals.seen)}</td>
                  <SegmentCells s={totals.screenToDoctor} change={totals.screenToDoctorChange} strong />
                  <SegmentCells s={totals.doctorToRx} change={totals.doctorToRxChange} strong />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">{SUPPRESSED_NOTE}</p>
        </>
      )}
    </Card>
  );
}

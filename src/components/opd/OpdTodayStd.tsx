"use client";

import { useState } from "react";
import type { OpdTodayStd as TodayStd } from "@/lib/opd/today-std-types";
import {
  PROVINCE_GROUPS,
  PROVINCE_MEASURES,
  PROVINCE_TARGET_MINUTES,
  PROVINCIAL_PERIODS,
  type ProvinceCell,
  type ProvinceMeasure,
  type ProvincialPeriodKey,
} from "@/lib/opd/province-types";
import { fmtNum } from "../format";
import { Card, Chip } from "../ui";
import { SUPPRESSED_NOTE, SUPPRESSED_TEXT } from "./history/historyFormat";
import { fmtAvg, verdictOf } from "./province/provinceFormat";

/**
 * "ค่าเฉลี่ยวันนี้ (คนที่จบแล้ว)" of /opd: today's provisional figures of the
 * standard query (db/023), the cells and hidden values of the แบบจังหวัด tab.
 * Public: aggregates only. The live queue figures above stay as they are.
 */

/** The hospital lines: all visits first, then the four groups. */
const GROUP_ORDER = ["total", "appt", "apptLx", "walkIn", "walkInLx"] as const;

const timeText = (iso: string) =>
  new Date(iso).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });

function Avg({ m, total }: { m: ProvinceMeasure; total: boolean }) {
  if (m.suppressed) return <span className="text-slate-500">{SUPPRESSED_TEXT}</span>;
  if (m.avg === null) return <span className="text-slate-500">-</span>;
  const verdict = total ? verdictOf(m.avg) : null;
  return (
    <span className="tabular-nums" title={`เฉลี่ย ${m.avg.toFixed(2)} นาที จาก ${fmtNum(m.n ?? 0)} คน`}>
      {verdict ? (
        <span
          className={`rounded px-1.5 py-px font-semibold ${
            verdict === "pass" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
          }`}
        >
          {fmtAvg(m.avg)}
          <span className="sr-only">{verdict === "pass" ? " ไม่เกินเกณฑ์" : " เกินเกณฑ์"}</span>
        </span>
      ) : (
        fmtAvg(m.avg)
      )}
      <span className="ml-1 text-slate-500">({fmtNum(m.n ?? 0)})</span>
    </span>
  );
}

function Line({ name, cell, strong, index }: { name: string; cell: ProvinceCell; strong: boolean; index: number | null }) {
  return (
    <tr className={strong ? "bg-brand-50 font-semibold" : undefined}>
      {index === null ? null : <td className="px-2 py-1.5 text-slate-500 tabular-nums">{index || ""}</td>}
      <th scope="row" className="px-2 py-1.5 text-left font-medium break-words">
        {name}
      </th>
      <td className="px-2 py-1.5 text-right tabular-nums">
        {cell.visits === null ? <span className="text-slate-500">{SUPPRESSED_TEXT}</span> : fmtNum(cell.visits)}
      </td>
      {PROVINCE_MEASURES.map((m) => (
        <td key={m.key} className="px-2 py-1.5 text-right whitespace-nowrap">
          <Avg m={cell.measures[m.key]} total={m.key === "total"} />
        </td>
      ))}
    </tr>
  );
}

function Head({ first, numbered }: { first: string; numbered: boolean }) {
  return (
    <thead>
      <tr className="border-b-2 border-brand-200 text-left text-slate-700">
        {numbered ? (
          <th scope="col" className="w-8 px-2 py-2 font-semibold">
            #
          </th>
        ) : null}
        <th scope="col" className="px-2 py-2 font-semibold">
          {first}
        </th>
        <th scope="col" className="px-2 py-2 text-right font-semibold">
          จำนวน (visit)
        </th>
        {PROVINCE_MEASURES.map((m) => (
          <th key={m.key} scope="col" className="px-2 py-2 text-right font-semibold">
            {m.label}
            <span className="block text-xs font-normal text-slate-500">เฉลี่ย นาที (คน)</span>
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** std: null = no figures for today yet; failed: the read failed (the board above is unaffected). */
export function OpdTodayStd({ std, failed = false }: { std: TodayStd | null; failed?: boolean }) {
  const [shift, setShift] = useState<ProvincialPeriodKey>("all");
  if (!std) {
    return (
      <Card title="ค่าเฉลี่ยวันนี้ (คนที่จบแล้ว)">
        <p className="text-xs text-slate-600">
          {failed ? "โหลดค่าเฉลี่ยวันนี้ไม่สำเร็จ ตัวเลขคิวด้านบนยังใช้ได้ตามปกติ" : "ยังไม่มีข้อมูลของวันนี้ (ระบบคำนวณทุก 5 นาทีระหว่างวัน)"}
        </p>
      </Card>
    );
  }
  const view = std.byShift[shift];
  const shiftLabel = PROVINCIAL_PERIODS.find((p) => p.key === shift)?.label ?? shift;
  return (
    <Card
      title="ค่าเฉลี่ยวันนี้ (คนที่จบแล้ว)"
      action={
        <span className="text-xs text-slate-600">
          คำนวณเมื่อ {timeText(std.computedAt)} น. · ปิด visit แล้ว {fmtNum(std.closed)} จาก {fmtNum(std.included)} visit
        </span>
      }
    >
      <div className="space-y-3">
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          ยังไม่สมบูรณ์จนปิดวัน ตัวเลขสุดท้ายดูที่แท็บแบบจังหวัดหรือสถิติย้อนหลังวันถัดไป
          {std.stale ? ` · ส่วนนี้ไม่ได้อัปเดตตั้งแต่ ${timeText(std.computedAt)} น.` : ""}
        </p>

        <div role="group" aria-label="ช่วงที่มาลงทะเบียน" className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-slate-600">ช่วงที่มาลงทะเบียน</span>
          {PROVINCIAL_PERIODS.map((p) => (
            <Chip key={p.key} active={p.key === shift} onClick={() => setShift(p.key)}>
              {p.label}
            </Chip>
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-xs">
            <caption className="sr-only">ค่าเฉลี่ยวันนี้ทั้งโรงพยาบาล แยกกลุ่มผู้ป่วย {shiftLabel}</caption>
            <Head first={`กลุ่มผู้ป่วย · ${shiftLabel}`} numbered={false} />
            <tbody className="divide-y divide-brand-100">
              {GROUP_ORDER.map((g) => (
                <Line
                  key={g}
                  name={PROVINCE_GROUPS.find((x) => x.key === g)?.label ?? g}
                  cell={view.total.cells[g]}
                  strong={g === "total"}
                  index={null}
                />
              ))}
            </tbody>
          </table>
        </div>

        <details className="rounded-md border border-brand-100">
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
            แยกตามแผนก (main_dep) <span className="text-xs font-normal text-slate-600">· {shiftLabel} · ทุกกลุ่มผู้ป่วย</span>
          </summary>
          <div className="overflow-x-auto border-t border-brand-100">
            <table className="w-full min-w-[760px] border-collapse text-xs">
              <caption className="sr-only">ค่าเฉลี่ยวันนี้แยกตามแผนก {shiftLabel}</caption>
              <Head first="แผนก (opd_name)" numbered />
              <tbody className="divide-y divide-brand-100">
                <Line name={view.total.name} cell={view.total.cells.total} strong index={0} />
                {view.rows.map((r, i) => (
                  <Line key={r.key} name={r.name} cell={r.cells.total} strong={false} index={i + 1} />
                ))}
              </tbody>
            </table>
          </div>
        </details>

        <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">
          <li>
            นิยามเดียวกับแท็บแบบจังหวัดและสถิติย้อนหลัง (query มาตรฐานจังหวัด): รอคัดกรอง = ลงทะเบียน → เริ่มซักประวัติ,
            รอพบแพทย์ = ซักประวัติเสร็จ → แพทย์เริ่มตรวจ, รอรับยา = แพทย์ตรวจเสร็จ → จ่ายยาครั้งสุดท้าย (ไม่มียา = 0),
            รวมทั้งหมด = ลงทะเบียน (เปิด visit) → รับยา/กลับบ้าน
          </li>
          <li>
            วันนี้ รอคัดกรองและรอพบแพทย์นับทันทีที่มีเวลาครบ ส่วนรอรับยาและรวมทั้งหมดนับเฉพาะ visit ที่ปิดแล้ว (ovstost 99)
            เพราะ visit ที่ยังไม่ปิดยังไม่รู้เวลารับยา ตัวเลขในวงเล็บคือจำนวนคนที่นับ ขั้นตอนบวกกันจึงไม่เท่ากับรวมทั้งหมด
          </li>
          <li>
            นับทุก visit ที่แผนกที่เปิด visit (main_dep) อยู่ในตารางแผนก รวม ER และบริการนอกสถานที่ ค่าติดลบนับรวมตามมาตรฐาน
            นัด = ovstist 02, มี LAB/X-RAY = มีใบสั่งแลปหรือเอกซเรย์ (ไม่นับตรวจพิเศษ), เช้า = ลงทะเบียนก่อน 12:00 น.
          </li>
          <li>
            สีของรวมทั้งหมด: เขียว ≤ {PROVINCE_TARGET_MINUTES} นาที แดง &gt; {PROVINCE_TARGET_MINUTES} นาที ·
            ตัวเลขชุดนี้ไม่ใช่ชุดเดียวกับตัวเลขคิวด้านบน (ซึ่งนับตามห้องตรวจที่พบแพทย์)
          </li>
          <li>{SUPPRESSED_NOTE}</li>
        </ul>
      </div>
    </Card>
  );
}

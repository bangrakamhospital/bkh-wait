import type { ReactNode } from "react";
import type { HistoryStd, HistoryStdLine } from "@/lib/opd/history-std-types";
import { PROVINCE_MEASURES, PROVINCE_TARGET_MINUTES, type ProvinceMeasure } from "@/lib/opd/province-types";
import { fmtNum } from "../../format";
import { SUPPRESSED_NOTE, SUPPRESSED_TEXT, fmtThaiDate, fmtThaiMonth } from "./historyFormat";
import { fmtAvg, verdictOf } from "../province/provinceFormat";

/**
 * The main part of /opd/history: the province's standard query (db/022) for
 * the period and the page's filter (ทั้งวัน / เช้า / บ่าย x group). The same
 * numbers and hidden cells as the แบบจังหวัด tab for the same range.
 */

const section = "space-y-3 rounded-lg border border-brand-100 bg-surface p-4 shadow-sm";

function Avg({ m, total }: { m: ProvinceMeasure; total: boolean }) {
  if (m.suppressed) return <span className="text-slate-500">{SUPPRESSED_TEXT}</span>;
  if (m.avg === null) return <span className="text-slate-500">-</span>;
  const verdict = total ? verdictOf(m.avg) : null;
  return (
    <span className="tabular-nums" title={`เฉลี่ย ${m.avg.toFixed(2)} นาที จาก ${fmtNum(m.n ?? 0)} คนที่มีเวลาครบช่วงนี้`}>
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

function Visits({ line }: { line: HistoryStdLine }) {
  if (line.cell.visits === null) return <span className="text-slate-500">{SUPPRESSED_TEXT}</span>;
  return <span className="tabular-nums">{fmtNum(line.cell.visits)}</span>;
}

/** A table of lines: name, visits, the four measures. */
function LinesTable({
  caption,
  head,
  lines,
  total,
  extra,
}: {
  caption: string;
  head: string;
  lines: HistoryStdLine[];
  total?: HistoryStdLine;
  extra?: (l: HistoryStdLine) => ReactNode;
}) {
  const row = (l: HistoryStdLine, i: number | null, strong: boolean) => (
    <tr key={l.key} className={strong ? "bg-brand-50 font-semibold" : undefined}>
      <td className="px-2 py-1.5 text-slate-500 tabular-nums">{i ?? ""}</td>
      <th scope="row" className="px-2 py-1.5 text-left font-medium break-words">
        {l.name}
        {extra ? extra(l) : null}
      </th>
      <td className="px-2 py-1.5 text-right">
        <Visits line={l} />
      </td>
      {PROVINCE_MEASURES.map((m) => (
        <td key={m.key} className="px-2 py-1.5 text-right whitespace-nowrap">
          <Avg m={l.cell.measures[m.key]} total={m.key === "total"} />
        </td>
      ))}
    </tr>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b-2 border-brand-200 text-left text-slate-700">
            <th scope="col" className="w-8 px-2 py-2 font-semibold">
              #
            </th>
            <th scope="col" className="px-2 py-2 font-semibold">
              {head}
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
        <tbody className="divide-y divide-brand-100">
          {total ? row(total, null, true) : null}
          {lines.map((l, i) => row(l, i + 1, false))}
        </tbody>
      </table>
    </div>
  );
}

function DaysNote({ std }: { std: HistoryStd }) {
  return (
    <p className="text-xs text-slate-700">
      มีข้อมูลตาม query มาตรฐาน {fmtNum(std.days)} จาก {fmtNum(std.calendarDays)} วัน
      {std.days < std.calendarDays ? " (วันที่ขาดคือยังไม่ได้คำนวณ ไม่ใช้ตัวเลขนิยามเดิมแทน)" : ""}
    </p>
  );
}

/** Definitions of the standard query (no rule "the steps add up to the total"). */
export function HistoryStdDefinitions() {
  return (
    <section className={section} aria-label="นิยามตาม query มาตรฐานจังหวัด">
      <h2 className="text-sm font-semibold">นิยาม (query มาตรฐานของจังหวัด)</h2>
      <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">
        <li>
          นับทุก visit ที่แผนกที่เปิด visit (main_dep) อยู่ในตารางแผนก รวม ER, งานที่ไม่พบแพทย์ และบริการนอกสถานที่
          แยกแผนกตาม main_dep (ไม่ใช่ห้องตรวจที่พบแพทย์ และไม่ใช้กฎรวมห้อง)
        </li>
        <li>
          รอคัดกรอง = ลงทะเบียน (OPD-NEW-VISIT หรือเวลามา) → เริ่มซักประวัติ, รอพบแพทย์ = ซักประวัติเสร็จ → แพทย์เริ่มตรวจ,
          รอรับยา = แพทย์ตรวจเสร็จ → จ่ายยาครั้งสุดท้าย (ไม่มียา = 0), รวมทั้งหมด = ลงทะเบียน → รับยา
        </li>
        <li>
          แต่ละช่วงคิดจากคนที่มีเวลาครบของช่วงนั้น (ตัวเลขในวงเล็บ) จึงเป็นคนละกลุ่มกันในแต่ละช่วง
          ขั้นตอนบวกกันจึง<span className="font-semibold">ไม่เท่ากับ</span>รวมทั้งหมด และรวมทั้งหมดรวมเวลาซักประวัติและเวลาตรวจด้วย
        </li>
        <li>
          ใช้เวลาของวัน (ไม่ดูวันที่) ค่าติดลบจากการลงเวลาสลับลำดับหรือข้ามเที่ยงคืนนับรวมในค่าเฉลี่ยตามมาตรฐาน
          นัด = ovstist 02, มี LAB/X-RAY = มีใบสั่งแลปหรือเอกซเรย์ (ไม่นับตรวจพิเศษ), เช้า = ลงทะเบียนก่อน 12:00 น.
        </li>
        <li>
          สีของรวมทั้งหมด: เขียว ≤ {PROVINCE_TARGET_MINUTES} นาที แดง &gt; {PROVINCE_TARGET_MINUTES} นาที (เทียบเวลารวมทั้งหมด)
          ตัวเลขชุดเดียวกับแท็บแบบจังหวัด
        </li>
        <li>{SUPPRESSED_NOTE}</li>
      </ul>
    </section>
  );
}

/** Summary, departments and trend of the standard query. filterLabel: the page's filter in words. */
export function HistoryStdView({ std, filterLabel }: { std: HistoryStd | null; filterLabel: string }) {
  if (!std) {
    return (
      <section className={section} aria-label="query มาตรฐานจังหวัด">
        <h2 className="text-sm font-semibold">เวลารอตาม query มาตรฐานจังหวัด</h2>
        <p className="text-xs text-slate-700">ยังไม่มีข้อมูลตาม query มาตรฐาน (ระบบคำนวณทุกวันหลังปิดวัน วันที่ผ่านมาต้องคำนวณย้อนหลัง)</p>
      </section>
    );
  }
  const unit = std.granularity === "day" ? "วันที่" : "เดือน";
  const trendName = (k: string) => (k.length === 7 ? fmtThaiMonth(k) : fmtThaiDate(k));
  return (
    <>
      <section className={section} aria-label="ภาพรวมทั้งโรงพยาบาล ตาม query มาตรฐานจังหวัด">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">
            ภาพรวมทั้งโรงพยาบาล ตาม query มาตรฐานจังหวัด <span className="text-brand-700">· {filterLabel}</span>
          </h2>
          <DaysNote std={std} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-md border border-brand-100 p-3">
            <div className="text-xs text-slate-600">จำนวน (visit)</div>
            <div className="text-base font-semibold tabular-nums">
              {std.total.cell.visits === null ? SUPPRESSED_TEXT : fmtNum(std.total.cell.visits)}
            </div>
          </div>
          {PROVINCE_MEASURES.map((m) => (
            <div key={m.key} className="rounded-md border border-brand-100 p-3">
              <div className="text-xs text-slate-600">{m.label} (นาที)</div>
              <div className="text-base font-semibold">
                <Avg m={std.total.cell.measures[m.key]} total={m.key === "total"} />
              </div>
            </div>
          ))}
        </div>
        {std.negatives > 0 ? (
          <p className="text-xs text-slate-600">
            คุณภาพข้อมูล: มีค่าติดลบ {fmtNum(std.negatives)} จาก {fmtNum(std.values)} ค่าในช่วงนี้ (ทุกกลุ่ม) ซึ่งนับรวมในค่าเฉลี่ยตามมาตรฐาน
          </p>
        ) : null}
      </section>

      <section className={section} aria-label="แยกตามแผนก ตาม query มาตรฐานจังหวัด">
        <h2 className="text-sm font-semibold">
          แยกตามแผนก (main_dep) <span className="text-brand-700">· {filterLabel}</span>
        </h2>
        <LinesTable
          caption={`เวลารอตาม query มาตรฐานแยกตามแผนก ${filterLabel}`}
          head="แผนก (opd_name)"
          lines={std.departments}
          total={std.total}
        />
      </section>

      {std.trend.length > 1 ? (
        <section className={section} aria-label={`ทั้งโรงพยาบาล ราย${unit === "วันที่" ? "วัน" : "เดือน"}`}>
          <h2 className="text-sm font-semibold">
            ทั้งโรงพยาบาล ราย{std.granularity === "day" ? "วัน" : "เดือน"} <span className="text-brand-700">· {filterLabel}</span>
          </h2>
          <LinesTable
            caption={`เวลารอตาม query มาตรฐาน ทั้งโรงพยาบาล ราย${std.granularity === "day" ? "วัน" : "เดือน"}`}
            head={unit}
            lines={std.trend.map((l) => ({ ...l, name: trendName(l.key) }))}
            extra={
              std.granularity === "month"
                ? (l) => <span className="block text-xs font-normal text-slate-500">{fmtNum(l.days)} วัน</span>
                : undefined
            }
          />
        </section>
      ) : null}
    </>
  );
}

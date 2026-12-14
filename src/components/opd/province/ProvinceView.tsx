import Link from "next/link";
import { ExternalLink } from "lucide-react";
import {
  PROVINCE_GROUPS,
  PROVINCE_MEASURES,
  PROVINCE_SITE_URL,
  PROVINCE_TARGET_MINUTES,
  PROVINCIAL_PERIODS,
  type ProvinceCell,
  type ProvinceMeasure,
  type ProvinceMeasureKey,
  type ProvinceRow,
  type ProvinceView as View,
} from "@/lib/opd/province-types";
import { fmtNum } from "../../format";
import { Card, inputClass } from "../../ui";
import { SUPPRESSED_NOTE, SUPPRESSED_TEXT, fmtThaiDate, fmtThaiMonth } from "../history/historyFormat";
import { ProvinceMonthSelect } from "./ProvinceClient";
import { cellState, fmtAvg, provinceHref, rangeHref, rangeLabel, verdictOf } from "./provinceFormat";

/** One line of a value cell: the same height in every column, so the five groups line up. */
const line = "flex h-5 items-center whitespace-nowrap";

/** "12 คน"; "ปกปิด" when suppressed. */
function Visits({ cell }: { cell: ProvinceCell }) {
  if (cell.visits === null) return <span className="text-slate-500">{SUPPRESSED_TEXT}</span>;
  return (
    <span className="tabular-nums">
      {fmtNum(cell.visits)}
      <span className="ml-1 text-slate-500">คน</span>
    </span>
  );
}

/** The province's AVG of a measure with its COUNT: "96.3 (286)"; "-" without values; "ปกปิด". */
function Average({ m, measure, badge }: { m: ProvinceMeasure; measure: ProvinceMeasureKey; badge: boolean }) {
  if (m.suppressed) return <span className="text-slate-500">{SUPPRESSED_TEXT}</span>;
  if (m.avg === null) return <span className="text-slate-500">-</span>;
  const verdict = badge && measure === "total" ? verdictOf(m.avg) : null;
  const value = fmtAvg(m.avg);
  return (
    <span className="tabular-nums" title={`เฉลี่ย ${m.avg.toFixed(2)} นาที จาก ${fmtNum(m.n ?? 0)} คนที่มีเวลาครบช่วงนี้`}>
      {verdict ? (
        <span
          className={`rounded px-1.5 py-px font-semibold ${
            verdict === "pass" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
          }`}
        >
          {value}
          <span className="sr-only">{verdict === "pass" ? " ไม่เกินเกณฑ์" : " เกินเกณฑ์"}</span>
        </span>
      ) : (
        value
      )}
      <span className="ml-1 text-slate-500">({fmtNum(m.n ?? 0)})</span>
    </span>
  );
}

/** The value columns of one row: five lines each. */
function ValueCells({ row }: { row: ProvinceRow }) {
  const cells = PROVINCE_GROUPS.map((g) => ({ key: g.key, cell: row.cells[g.key] }));
  return (
    <>
      <td className="px-2 py-2 align-top text-slate-700">
        {PROVINCE_GROUPS.map((g) => (
          <div key={g.key} className={`${line} ${g.key === "total" ? "font-semibold text-slate-900" : ""}`}>
            {g.label}
          </div>
        ))}
      </td>
      <td className="px-2 py-2 align-top text-right">
        {cells.map(({ key, cell }) => (
          <div key={key} className={`${line} justify-end ${key === "total" ? "font-semibold" : ""}`}>
            <Visits cell={cell} />
          </div>
        ))}
      </td>
      {PROVINCE_MEASURES.map((m) => (
        <td key={m.key} className="px-2 py-2 align-top">
          {cells.map(({ key, cell }) => (
            <div key={key} className={`${line} justify-end ${key === "total" ? "font-semibold" : ""}`}>
              <Average m={cell.measures[m.key]} measure={m.key} badge />
            </div>
          ))}
        </td>
      ))}
    </>
  );
}

/** Wide screens: one table, five lines per department (like the province's query output). */
function ProvinceTable({ view }: { view: View }) {
  return (
    <div className="hidden overflow-x-auto lg:block">
      <table className="w-full min-w-[1100px] table-fixed border-collapse text-xs">
        <caption className="sr-only">
          เวลารอคอยตาม query มาตรฐานของจังหวัด แยกตามแผนก {rangeLabel(view.range)} ช่วง
          {PROVINCIAL_PERIODS.find((p) => p.key === view.shift)?.label}
        </caption>
        <colgroup>
          <col className="w-[3%]" />
          <col className="w-[19%]" />
          <col className="w-[14%]" />
          <col className="w-[8%]" />
          <col className="w-[14%]" />
          <col className="w-[14%]" />
          <col className="w-[14%]" />
          <col className="w-[14%]" />
        </colgroup>
        <thead>
          <tr className="border-b-2 border-brand-200 text-left text-slate-700">
            <th scope="col" className="px-2 py-2 font-semibold">
              #
            </th>
            <th scope="col" className="px-2 py-2 font-semibold">
              แผนก (opd_name)
            </th>
            <th scope="col" className="px-2 py-2 font-semibold">
              กลุ่ม
            </th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">
              จำนวน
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
          <tr className="bg-brand-50">
            <td className="px-2 py-2 align-top" />
            <th scope="row" className="px-2 py-2 text-left align-top font-semibold">
              {view.total.name}
              <span className="block text-xs font-normal text-slate-600">{fmtNum(view.rows.length)} แผนก</span>
            </th>
            <ValueCells row={view.total} />
          </tr>
          {view.rows.map((row, i) => (
            <tr key={row.key}>
              <td className="px-2 py-2 align-top text-slate-500 tabular-nums">{i + 1}</td>
              <th scope="row" className="px-2 py-2 text-left align-top font-medium break-words">
                {row.name}
              </th>
              <ValueCells row={row} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phones and tablets: one card per department with a small table of the five groups. */
function ProvinceCard({ row, index }: { row: ProvinceRow; index: number | null }) {
  const isTotal = index === null;
  return (
    <li className={`rounded-md border p-3 ${isTotal ? "border-brand-200 bg-brand-50" : "border-brand-100"}`}>
      <h3 className="text-sm font-semibold">
        {index !== null ? <span className="mr-1.5 text-xs font-normal text-slate-500">{index}</span> : null}
        {row.name}
      </h3>
      <table className="mt-2 w-full table-fixed text-xs">
        <colgroup>
          <col className="w-[22%]" />
          <col className="w-[14%]" />
          <col className="w-[16%]" />
          <col className="w-[16%]" />
          <col className="w-[16%]" />
          <col className="w-[16%]" />
        </colgroup>
        <thead>
          <tr className="text-right text-slate-600">
            <th scope="col" className="py-1 text-left font-medium">
              กลุ่ม
            </th>
            <th scope="col" className="py-1 font-medium">
              คน
            </th>
            {PROVINCE_MEASURES.map((m) => (
              <th key={m.key} scope="col" className="py-1 font-medium" title={m.label}>
                {m.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-brand-100">
          {PROVINCE_GROUPS.map((g) => {
            const cell = row.cells[g.key];
            return (
              <tr key={g.key} className={`text-right tabular-nums ${g.key === "total" ? "font-semibold" : ""}`}>
                <th scope="row" className="py-1 text-left font-normal" title={g.label}>
                  {g.short}
                </th>
                <td className="py-1">{cell.visits === null ? SUPPRESSED_TEXT : fmtNum(cell.visits)}</td>
                {PROVINCE_MEASURES.map((m) => {
                  const v = cell.measures[m.key];
                  const verdict = m.key === "total" ? verdictOf(v.avg) : null;
                  const text = v.suppressed ? SUPPRESSED_TEXT : v.avg === null ? "-" : fmtAvg(v.avg);
                  return (
                    <td key={m.key} className="py-1" title={v.n === null ? undefined : `${fmtNum(v.n)} คน`}>
                      {verdict && !v.suppressed ? (
                        <span
                          className={`rounded px-1 ${verdict === "pass" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}
                        >
                          {text}
                        </span>
                      ) : (
                        text
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </li>
  );
}

/** Notes below the table: the definition (the province's query), coverage, data quality and suppression. */
function Notes({ view }: { view: View }) {
  const anySuppressed = [view.total, ...view.rows].some((r) =>
    PROVINCE_GROUPS.some(
      (g) => r.cells[g.key].suppressed || PROVINCE_MEASURES.some((m) => r.cells[g.key].measures[m.key].suppressed),
    ),
  );
  const allEmpty = cellState(view.total.cells.total) === "none";
  return (
    <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">
      <li>
        ใช้นิยามตาม <span className="font-semibold">query มาตรฐานของจังหวัด</span> (สสจ.) คำนวณจากข้อมูล HOSxP ของโรงพยาบาล
        แยกตามแผนกที่เปิด visit (main_dep) นับทุก visit ที่แผนกมีในตารางแผนก รวม ER, งานที่ไม่พบแพทย์ และบริการนอกสถานที่{" "}
        <a
          href={PROVINCE_SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 text-brand-700 underline underline-offset-2"
        >
          หน้าของจังหวัด
          <ExternalLink size={12} aria-hidden />
        </a>
      </li>
      <li>
        รอคัดกรอง = ลงทะเบียน (OPD-NEW-VISIT หรือเวลามา) → เริ่มซักประวัติ, รอพบแพทย์ = ซักประวัติเสร็จ → แพทย์เริ่มตรวจ,
        รอรับยา = แพทย์ตรวจเสร็จ → จ่ายยาครั้งสุดท้าย (ไม่มียา = 0), รวมทั้งหมด = ลงทะเบียน → รับยา (รวมเวลาซักประวัติและตรวจ
        จึงไม่เท่ากับผลบวกสามช่อง) ใช้เวลาเริ่ม/เสร็จที่เร็วที่สุดของแต่ละขั้นตอน
      </li>
      <li>
        ค่าเฉลี่ย = ผลรวมนาที ÷ จำนวนคนที่มีเวลาครบของช่วงนั้น (ตัวเลขในวงเล็บ) คนที่ไม่มีเวลาไม่นับ ค่าติดลบนับรวมตามมาตรฐาน
        จำนวน = visit ทั้งหมดของกลุ่ม นัด = ประเภทการมามาตามนัด (ovstist 02) มี LAB/X-RAY = มีใบสั่งแลปหรือเอกซเรย์อย่างน้อย 1 ใบ
        เช้า = ลงทะเบียนก่อน 12:00 น. บ่าย = ตั้งแต่ 12:00 น.
      </li>
      <li>
        สีของรวมทั้งหมด: เขียว = ไม่เกิน {PROVINCE_TARGET_MINUTES} นาที แดง = เกิน (เทียบกับเวลารวมทั้งหมด ลงทะเบียน → รับยา
        ตัดสินจากค่าที่แสดง)
      </li>
      {!allEmpty && view.negatives > 0 ? (
        <li>
          คุณภาพข้อมูล: มีค่าติดลบ {fmtNum(view.negatives)} จาก {fmtNum(view.values)} ค่า (ลงเวลาขั้นตอนสลับลำดับ หรือข้ามเที่ยงคืน)
          ซึ่งนับรวมในค่าเฉลี่ยตามมาตรฐาน
        </li>
      ) : null}
      <li>แสดงเฉพาะวันที่ผ่านไปแล้ว (ไม่รวมวันนี้) ซึ่งระบบคำนวณหลังปิดวัน</li>
      {anySuppressed ? <li>{SUPPRESSED_NOTE}</li> : null}
    </ul>
  );
}

/** The date range form (GET, no script needed): the range of the data only. */
function RangeForm({ view }: { view: View }) {
  return (
    <form action="/opd/province" method="get" className="flex flex-wrap items-end gap-2 text-xs text-slate-700">
      {view.shift !== "all" ? <input type="hidden" name="shift" value={view.shift} /> : null}
      <label className="flex items-center gap-1">
        ตั้งแต่
        <input
          type="date"
          name="from"
          required
          defaultValue={view.range.from}
          min={view.firstDay}
          max={view.lastDay}
          className={inputClass.replace("w-full", "w-auto")}
        />
      </label>
      <label className="flex items-center gap-1">
        ถึง
        <input
          type="date"
          name="to"
          required
          defaultValue={view.range.to}
          min={view.firstDay}
          max={view.lastDay}
          className={inputClass.replace("w-full", "w-auto")}
        />
      </label>
      <button type="submit" className="rounded-md border border-brand-200 bg-surface px-3 py-1.5 hover:bg-brand-50">
        แสดง
      </button>
    </form>
  );
}

/** The whole tab below the page heading. */
export function ProvinceView({ view }: { view: View }) {
  const monthOptions = view.months.map((m) => ({
    value: m.month,
    label: `${fmtThaiMonth(m.month)} (${fmtNum(m.days)} วัน)`,
    href: provinceHref({ shift: view.shift, month: m.month }),
  }));

  return (
    <Card>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="ช่วงเวลาที่มาลงทะเบียน" className="inline-flex overflow-hidden rounded-md border border-brand-200">
            {PROVINCIAL_PERIODS.map((p) => {
              const active = p.key === view.shift;
              return (
                <Link
                  key={p.key}
                  href={rangeHref(p.key, view.range)}
                  scroll={false}
                  aria-current={active ? "true" : undefined}
                  className={`border-l border-brand-200 px-4 py-1.5 text-sm first:border-l-0 ${
                    active ? "bg-brand-600 font-semibold text-white" : "bg-surface text-slate-700 hover:bg-brand-50"
                  }`}
                >
                  {p.label}
                </Link>
              );
            })}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <ProvinceMonthSelect value={view.range.month ?? ""} options={monthOptions} />
            <RangeForm view={view} />
          </div>
        </div>

        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-sm font-semibold">{rangeLabel(view.range)}</h2>
          <span className="text-xs text-slate-600">
            มีข้อมูล {fmtNum(view.days)} จาก {fmtNum(view.calendarDays)} วัน
            {view.days < view.calendarDays ? " (วันที่ไม่มีคือยังไม่ได้คำนวณ หรือเป็นวันนี้)" : ""}
          </span>
        </div>

        <ProvinceTable view={view} />
        <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
          <ProvinceCard row={view.total} index={null} />
          {view.rows.map((row, i) => (
            <ProvinceCard key={row.key} row={row} index={i + 1} />
          ))}
        </ul>
        <p className="text-xs text-slate-600 lg:hidden">LX = มี LAB/X-RAY · ค่าในตารางคือเวลาเฉลี่ย (นาที)</p>
        <Notes view={view} />
        <p className="text-xs text-slate-500">
          ข้อมูลที่คำนวณแล้วตั้งแต่ {fmtThaiDate(view.firstDay)} ถึง {fmtThaiDate(view.lastDay)}
        </p>
      </div>
    </Card>
  );
}

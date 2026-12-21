import Link from "next/link";
import { ExternalLink } from "lucide-react";
import {
  PROVINCE_BASES,
  PROVINCE_DEFINITIONS,
  PROVINCE_MEASURES,
  PROVINCE_SITE_URL,
  PROVINCE_TARGET_MINUTES,
  PROVINCIAL_PERIODS,
  type ProvinceCell,
  type ProvinceGroupDef,
  type ProvinceMeasure,
  type ProvinceMeasureKey,
  type ProvinceRow,
  type ProvinceView as View,
} from "@/lib/opd/province-types";
import { fmtNum } from "../../format";
import { Card, inputClass } from "../../ui";
import { SUPPRESSED_NOTE, SUPPRESSED_TEXT, fmtThaiDate, fmtThaiMonth } from "../history/historyFormat";
import { ProvinceChart } from "./ProvinceChart";
import { ProvinceMonthSelect } from "./ProvinceClient";
import { cellState, fmtAvg, fmtMin, provinceHref, rangeHref, rangeLabel, verdictOf, type ProvinceMode } from "./provinceFormat";

/** One line of a value cell: the same height in every column, so the groups line up. */
const line = "flex h-5 items-center whitespace-nowrap";

/** "แผนก" or "สาขา": what a row is. */
const unitOf = (view: Pick<View, "basis">) => (view.basis === "dep" ? "แผนก" : "สาขา");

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

/** The province's AVG of a measure with its COUNT: "96.3 นาที (286 คน)"; "-" without values; "ปกปิด". */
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
      <span className="ml-1">นาที</span>
      <span className="ml-1 text-slate-500">({fmtNum(m.n ?? 0)} คน)</span>
    </span>
  );
}

/** The value columns of one row: one line per group. */
function ValueCells({ row, groups }: { row: ProvinceRow; groups: readonly ProvinceGroupDef[] }) {
  return (
    <>
      <td className="px-2 py-2 align-top text-slate-700">
        {groups.map((g) => (
          <div key={g.key} className={`${line} ${g.key === "total" ? "font-semibold text-slate-900" : ""}`} title={g.label}>
            {g.label}
          </div>
        ))}
      </td>
      <td className="px-2 py-2 align-top text-right">
        {groups.map((g) => (
          <div key={g.key} className={`${line} justify-end ${g.key === "total" ? "font-semibold" : ""}`}>
            <Visits cell={row.cells[g.key]} />
          </div>
        ))}
      </td>
      {PROVINCE_MEASURES.map((m) => (
        <td key={m.key} className="px-2 py-2 align-top">
          {groups.map((g) => (
            <div key={g.key} className={`${line} justify-end ${g.key === "total" ? "font-semibold" : ""}`}>
              <Average m={row.cells[g.key].measures[m.key]} measure={m.key} badge />
            </div>
          ))}
        </td>
      ))}
    </>
  );
}

/** Wide screens: one table, one line per group (like the province's output). */
function ProvinceTable({ view }: { view: View }) {
  const unit = unitOf(view);
  return (
    <div className="hidden overflow-x-auto lg:block">
      <table className="w-full min-w-[1180px] table-fixed border-collapse text-xs">
        <caption className="sr-only">
          เวลารอคอย แยกตาม{unit} {rangeLabel(view.range)} ช่วง
          {PROVINCIAL_PERIODS.find((p) => p.key === view.shift)?.label}
        </caption>
        <colgroup>
          <col className="w-[3%]" />
          <col className="w-[15%]" />
          <col className={view.basis === "dep" ? "w-[14%]" : "w-[18%]"} />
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
              {unit} (opd_name)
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
                <span className="block text-xs font-normal text-slate-500">เฉลี่ย นาที (จำนวนคน)</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-brand-100">
          <tr className="bg-brand-50">
            <td className="px-2 py-2 align-top" />
            <th scope="row" className="px-2 py-2 text-left align-top font-semibold">
              {view.total.name}
              <span className="block text-xs font-normal text-slate-600">
                {fmtNum(view.rows.length)} {unit}
              </span>
            </th>
            <ValueCells row={view.total} groups={view.groups} />
          </tr>
          {view.rows.map((row, i) => (
            <tr key={row.key}>
              <td className="px-2 py-2 align-top text-slate-500 tabular-nums">{i + 1}</td>
              <th scope="row" className="px-2 py-2 text-left align-top font-medium break-words">
                {view.basis === "spclty" ? <span className="mr-1 text-slate-500">{row.key}</span> : null}
                {row.name}
              </th>
              <ValueCells row={row} groups={view.groups} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phones and tablets: one card per row with a small table of the groups. */
function ProvinceCard({ row, index, groups }: { row: ProvinceRow; index: number | null; groups: readonly ProvinceGroupDef[] }) {
  const isTotal = index === null;
  return (
    <li className={`rounded-md border p-3 ${isTotal ? "border-brand-200 bg-brand-50" : "border-brand-100"}`}>
      <h3 className="text-sm font-semibold">
        {index !== null ? <span className="mr-1.5 text-xs font-normal text-slate-500">{index}</span> : null}
        {row.name}
      </h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[30rem] text-xs">
          <thead>
            <tr className="text-right text-slate-600">
              <th scope="col" className="py-1 text-left font-medium">
                กลุ่ม
              </th>
              <th scope="col" className="py-1 font-medium">
                จำนวน
              </th>
              {PROVINCE_MEASURES.map((m) => (
                <th key={m.key} scope="col" className="py-1 font-medium" title={m.label}>
                  {m.short}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-100">
            {groups.map((g) => {
              const cell = row.cells[g.key];
              return (
                <tr key={g.key} className={`text-right tabular-nums ${g.key === "total" ? "font-semibold" : ""}`}>
                  <th scope="row" className="py-1 text-left font-normal" title={g.label}>
                    {g.short}
                  </th>
                  <td className="whitespace-nowrap py-1">{cell.visits === null ? SUPPRESSED_TEXT : `${fmtNum(cell.visits)} คน`}</td>
                  {PROVINCE_MEASURES.map((m) => {
                    const v = cell.measures[m.key];
                    const verdict = m.key === "total" ? verdictOf(v.avg) : null;
                    const text = v.suppressed ? SUPPRESSED_TEXT : v.avg === null ? "-" : fmtMin(v.avg);
                    return (
                      <td key={m.key} className="whitespace-nowrap py-1 pl-2" title={v.n === null ? undefined : `${fmtNum(v.n)} คน`}>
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
      </div>
    </li>
  );
}

/** Notes below the table: the definition, coverage, data quality and suppression. */
function Notes({ view }: { view: View }) {
  const anySuppressed = [view.total, ...view.rows].some((r) =>
    view.groups.some(
      (g) => r.cells[g.key].suppressed || PROVINCE_MEASURES.some((m) => r.cells[g.key].measures[m.key].suppressed),
    ),
  );
  const allEmpty = cellState(view.total.cells.total) === "none";
  const site = (
    <a
      href={PROVINCE_SITE_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-0.5 text-brand-700 underline underline-offset-2"
    >
      หน้าของจังหวัด
      <ExternalLink size={12} aria-hidden />
    </a>
  );
  return (
    <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">
      {view.basis === "dep" ? (
        <li>
          ใช้นิยามตาม <span className="font-semibold">query มาตรฐานของจังหวัด</span> (สสจ.) คำนวณจากข้อมูล HOSxP ของโรงพยาบาล
          แยกตามแผนกที่เปิด visit (main_dep) นับทุก visit ที่แผนกมีในตารางแผนก รวม ER, งานที่ไม่พบแพทย์ และบริการนอกสถานที่ {site}
        </li>
      ) : view.definition === "manual" ? (
        <li>
          ใช้นิยาม <span className="font-semibold">ตามคู่มือจังหวัด</span> แยกตามสาขา (ovst.spclty = opd_code ของจังหวัด รวมสาขาฉุกเฉิน)
          ไม่นับ visit ที่ admit จาก visit นั้น ผู้ที่ส่งยาทางไปรษณีย์หรือไรเดอร์ (มีรายการส่งยา) นับรอรับยา = 0 นาที
          มีตรวจเพิ่ม = มีใบสั่ง LAB หรือ X-RAY หรือมีค่าตรวจพิเศษ (หมวดรายได้ 09 ค่าตรวจวินิจฉัยโดยวิธีพิเศษ) {site}
        </li>
      ) : (
        <li>
          ใช้นิยาม <span className="font-semibold">ตาม query จังหวัด (txt)</span> แยกตามสาขา (ovst.spclty) นับทุก visit
          รวม visit ที่ admit และไม่ยกเว้นการส่งยา มีตรวจเพิ่ม = มีใบสั่ง LAB หรือ X-RAY {site}
        </li>
      )}
      {view.basis === "spclty" ? (
        <li>
          กลุ่มตามคู่มือจังหวัด: A = มาตามนัด (ovstist 02), W = มาเอง; 1 = ลงทะเบียนก่อน 12:00 น. ไม่มีตรวจเพิ่ม, 2 = ตั้งแต่ 12:00 น.
          ไม่มีตรวจเพิ่ม, 3 = ก่อน 12:00 น. มีตรวจเพิ่ม, 4 = ตั้งแต่ 12:00 น. มีตรวจเพิ่ม (เลือกเช้าหรือบ่ายจะแสดงเฉพาะกลุ่มของช่วงนั้น)
        </li>
      ) : null}
      <li>
        รอคัดกรอง = ลงทะเบียน (OPD-NEW-VISIT หรือเวลามา) → เริ่มซักประวัติ, รอพบแพทย์ = ซักประวัติเสร็จ → แพทย์เริ่มตรวจ,
        รอรับยา = แพทย์ตรวจเสร็จ → จ่ายยาครั้งสุดท้าย (ไม่มียา = 0 นาที), รวมทั้งหมด = ลงทะเบียน → รับยา (รวมเวลาซักประวัติและตรวจ
        จึงไม่เท่ากับผลบวกสามช่อง) ใช้เวลาเริ่ม/เสร็จที่เร็วที่สุดของแต่ละขั้นตอน
      </li>
      <li>
        ค่าเฉลี่ย = ผลรวมนาที ÷ จำนวนคนที่มีเวลาครบของช่วงนั้น (ในวงเล็บ) คนที่ไม่มีเวลาไม่นับ ค่าติดลบนับรวมตามมาตรฐาน
        จำนวน = visit ทั้งหมดของกลุ่ม
        {view.basis === "dep"
          ? " นัด = ประเภทการมามาตามนัด (ovstist 02) มี LAB/X-RAY = มีใบสั่งแลปหรือเอกซเรย์อย่างน้อย 1 ใบ เช้า = ลงทะเบียนก่อน 12:00 น. บ่าย = ตั้งแต่ 12:00 น."
          : ""}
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
      {view.basis === "dep" ? <input type="hidden" name="by" value="dep" /> : null}
      {view.basis === "spclty" && view.definition === "txt" ? <input type="hidden" name="def" value="txt" /> : null}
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

/** A row of links, one active (segmented control). */
function Segmented({ label, items }: { label: string; items: readonly { key: string; text: string; href: string; active: boolean; title?: string }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-slate-600">{label}</span>
      <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-brand-200">
        {items.map((x) => (
          <Link
            key={x.key}
            href={x.href}
            scroll={false}
            title={x.title}
            aria-current={x.active ? "true" : undefined}
            className={`border-l border-brand-200 px-3 py-1.5 text-xs first:border-l-0 ${
              x.active ? "bg-brand-600 font-semibold text-white" : "bg-surface text-slate-700 hover:bg-brand-50"
            }`}
          >
            {x.text}
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * "แบ่งตาม" and "นิยาม" (also shown by the page when the chosen rows have no
 * data yet). A change keeps the period and goes to the latest month.
 */
export function ProvinceModes({ mode }: { mode: ProvinceMode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Segmented
        label="แบ่งตาม"
        items={PROVINCE_BASES.map((b) => ({
          key: b.key,
          text: b.label,
          href: provinceHref({ ...mode, basis: b.key }),
          active: b.key === mode.basis,
        }))}
      />
      {mode.basis === "spclty" ? (
        <Segmented
          label="นิยาม"
          items={PROVINCE_DEFINITIONS.map((d) => ({
            key: d.key,
            text: d.label,
            title: d.hint,
            href: provinceHref({ ...mode, definition: d.key }),
            active: d.key === mode.definition,
          }))}
        />
      ) : null}
    </div>
  );
}

/** The whole tab below the page heading. */
export function ProvinceView({ view }: { view: View }) {
  const mode: ProvinceMode = { shift: view.shift, basis: view.basis, definition: view.definition };
  const unit = unitOf(view);
  const monthOptions = view.months.map((m) => ({
    value: m.month,
    label: `${fmtThaiMonth(m.month)} (${fmtNum(m.days)} วัน)`,
    href: provinceHref({ ...mode, month: m.month }),
  }));
  const definitionHint = view.basis === "spclty" ? PROVINCE_DEFINITIONS.find((d) => d.key === view.definition)?.hint : null;

  return (
    <Card>
      <div className="space-y-3">
        <ProvinceModes mode={mode} />
        {definitionHint ? <p className="text-xs text-slate-600">{definitionHint}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="ช่วงเวลาที่มาลงทะเบียน" className="inline-flex overflow-hidden rounded-md border border-brand-200">
            {PROVINCIAL_PERIODS.map((p) => {
              const active = p.key === view.shift;
              return (
                <Link
                  key={p.key}
                  href={rangeHref({ ...mode, shift: p.key }, view.range)}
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

        <ProvinceChart total={view.total} rows={view.rows} unit={unit} />

        <ProvinceTable view={view} />
        <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
          <ProvinceCard row={view.total} index={null} groups={view.groups} />
          {view.rows.map((row, i) => (
            <ProvinceCard key={row.key} row={row} index={i + 1} groups={view.groups} />
          ))}
        </ul>
        <p className="text-xs text-slate-600 lg:hidden">
          {view.basis === "dep" ? "LX = มี LAB/X-RAY · " : "A = นัด, W = มาเอง, 1/3 = เช้า, 2/4 = บ่าย, 3/4 = มีตรวจเพิ่ม · "}
          ค่าในตารางคือเวลาเฉลี่ย (นาที)
        </p>
        <Notes view={view} />
        <p className="text-xs text-slate-500">
          ข้อมูลที่คำนวณแล้วตั้งแต่ {fmtThaiDate(view.firstDay)} ถึง {fmtThaiDate(view.lastDay)}
        </p>
      </div>
    </Card>
  );
}

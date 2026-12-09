import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink } from "lucide-react";
import {
  PROVINCE_GROUPS,
  PROVINCE_MAX_MONTHS,
  PROVINCE_SITE_URL,
  PROVINCE_TARGET_MINUTES,
  PROVINCE_WAITS,
  PROVINCIAL_PERIODS,
  type ProvinceCell,
  type ProvinceRow,
  type ProvinceView as View,
} from "@/lib/opd/province-types";
import { fmtNum } from "../../format";
import { Card } from "../../ui";
import { SUPPRESSED_NOTE, SUPPRESSED_TEXT, fmtMin1, fmtThaiDate, fmtThaiMonth, niceMax } from "../history/historyFormat";
import { ProvinceCardLink, ProvinceMonthSelect, ProvinceRowLink } from "./ProvinceClient";
import { SHORT_GROUP_LABELS, cellState, fmtDayShort, provinceHref, verdictOf } from "./provinceFormat";

/** Colours of the three waits (bar and legend), in PROVINCE_WAITS order. */
const WAIT_COLORS = ["bg-sky-400", "bg-brand-500", "bg-amber-400"] as const;

/** One line of a value cell: the same height in every column, so the five groups line up. */
const line = "flex h-5 items-center whitespace-nowrap";

const rowName = (view: View, key: string) => (view.month ? fmtDayShort(key) : fmtThaiMonth(key));

/** "12 คน" (title: of how many seen by a doctor); "ปกปิด" when suppressed. */
function Count({ cell }: { cell: ProvinceCell }) {
  const title =
    cell.n === null
      ? `พบแพทย์ ${fmtNum(cell.seen)} คน (ค่าปกปิด)`
      : `ใช้คิดเวลาเฉลี่ย ${fmtNum(cell.n)} จากผู้ที่พบแพทย์ ${fmtNum(cell.seen)} คน`;
  return (
    <span title={title} className="tabular-nums">
      {cell.n === null ? (
        <span className="text-slate-500">{SUPPRESSED_TEXT}</span>
      ) : (
        <>
          {fmtNum(cell.n)}
          <span className="ml-1 text-slate-500">คน</span>
        </>
      )}
    </span>
  );
}

/** "เฉลี่ย 12.3 นาที", "-" without a value, "ปกปิด" when suppressed. */
function Average({ cell, value }: { cell: ProvinceCell; value: number | null }) {
  const state = cellState(cell);
  if (state === "suppressed") return <span className="text-slate-500">{SUPPRESSED_TEXT}</span>;
  if (value === null) return <span className="text-slate-500">-</span>;
  return (
    <span className="tabular-nums">
      <span className="mr-1 text-slate-500">เฉลี่ย</span>
      {fmtMin1(value)}
      <span className="ml-1 text-slate-500">นาที</span>
    </span>
  );
}

/** The total as a green / red badge against the target, with the verdict in words for screen readers. */
function TotalBadge({ cell }: { cell: ProvinceCell }) {
  const state = cellState(cell);
  if (state === "suppressed") return <span className="text-slate-500">{SUPPRESSED_TEXT}</span>;
  const verdict = verdictOf(cell.total);
  if (cell.total === null || verdict === null) return <span className="text-slate-500">-</span>;
  return (
    <span className="tabular-nums">
      <span className="mr-1 text-slate-500">เฉลี่ย</span>
      <span
        className={`rounded px-1.5 py-px font-semibold ${
          verdict === "pass" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
        }`}
        title={verdict === "pass" ? `ไม่เกิน ${PROVINCE_TARGET_MINUTES} นาที` : `เกิน ${PROVINCE_TARGET_MINUTES} นาที`}
      >
        {fmtMin1(cell.total)}
      </span>
      <span className="ml-1 text-slate-500">นาที</span>
      <span className="sr-only">{verdict === "pass" ? " ไม่เกินเกณฑ์" : " เกินเกณฑ์"}</span>
    </span>
  );
}

/** Stacked bar of the three waits with a marker at the target; decorative (the values are in text). */
function WaitBar({ cell, max }: { cell: ProvinceCell; max: number }) {
  if (cellState(cell) !== "ok") return <div className="h-2.5 w-full" aria-hidden />;
  const pct = (v: number | null) => `${(Math.max(0, v ?? 0) / max) * 100}%`;
  return (
    <div className="relative h-2.5 w-full rounded-sm bg-slate-100" aria-hidden>
      <div className="absolute inset-y-0 left-0 flex w-full overflow-hidden rounded-sm">
        {PROVINCE_WAITS.map((w, i) => (
          <div key={w.key} className={WAIT_COLORS[i]} style={{ width: pct(cell[w.key]) }} />
        ))}
      </div>
      <div
        className="absolute -inset-y-0.5 w-0.5 bg-red-700"
        style={{ left: `calc(${(PROVINCE_TARGET_MINUTES / max) * 100}% - 1px)` }}
      />
    </div>
  );
}

function Legend({ max }: { max: number }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700" aria-hidden>
      {PROVINCE_WAITS.map((w, i) => (
        <span key={w.key} className="inline-flex items-center gap-1">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${WAIT_COLORS[i]}`} />
          {w.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-3 w-0.5 bg-red-700" />
        เกณฑ์ {PROVINCE_TARGET_MINUTES} นาที
      </span>
      <span>แถบเต็ม = {fmtNum(max)} นาที</span>
    </div>
  );
}

/** "คำนวณได้ 20 จาก 22 วัน" when some finalized days of the row have no valid groups yet. */
function DaysNote({ row }: { row: ProvinceRow }) {
  if (row.daysWithData === row.days) return null;
  return (
    <span className="block text-xs font-normal text-amber-800">
      คำนวณได้ {fmtNum(row.days)} จาก {fmtNum(row.daysWithData)} วัน
    </span>
  );
}

/** The value columns of one row: five lines each. */
function ValueCells({ row, max }: { row: ProvinceRow; max: number }) {
  const cells = PROVINCE_GROUPS.map((g) => ({ key: g.key, cell: row.cells[g.key] }));
  const col = (render: (cell: ProvinceCell) => ReactNode, className = "") => (
    <td className={`px-2 py-2 align-top ${className}`}>
      {cells.map(({ key, cell }) => (
        <div key={key} className={`${line} ${key === "total" ? "font-semibold" : ""}`}>
          {render(cell)}
        </div>
      ))}
    </td>
  );
  return (
    <>
      <td className="px-2 py-2 align-top text-slate-700">
        {PROVINCE_GROUPS.map((g) => (
          <div key={g.key} className={`${line} ${g.key === "total" ? "font-semibold text-slate-900" : ""}`}>
            {g.label}
          </div>
        ))}
      </td>
      {col((c) => <Count cell={c} />, "text-right [&>div]:justify-end")}
      {PROVINCE_WAITS.map((w) => (
        <td key={w.key} className="px-2 py-2 align-top">
          {cells.map(({ key, cell }) => (
            <div key={key} className={`${line} justify-end ${key === "total" ? "font-semibold" : ""}`}>
              <Average cell={cell} value={cell[w.key]} />
            </div>
          ))}
        </td>
      ))}
      {col((c) => <TotalBadge cell={c} />, "[&>div]:justify-end")}
      {col((c) => <WaitBar cell={c} max={max} />)}
    </>
  );
}

/** Wide screens: one table, five lines per value cell (like the provincial dashboard). */
function ProvinceTable({ view, max }: { view: View; max: number }) {
  const unit = view.month ? "วันที่" : "เดือน";
  const totalLabel = view.month ? "รวมทั้งเดือน" : "รวมทุกเดือน";
  return (
    <div className="hidden overflow-x-auto lg:block">
      <table className="w-full min-w-[1100px] table-fixed border-collapse text-xs">
        <caption className="sr-only">
          เวลารอเฉลี่ยแบบจังหวัด {view.month ? `รายวัน ${fmtThaiMonth(view.month)}` : "รายเดือน"} ช่วง
          {PROVINCIAL_PERIODS.find((p) => p.key === view.shift)?.label}
        </caption>
        <colgroup>
          <col className="w-[3%]" />
          <col className="w-[14%]" />
          <col className="w-[17%]" />
          <col className="w-[8%]" />
          <col className="w-[11%]" />
          <col className="w-[11%]" />
          <col className="w-[11%]" />
          <col className="w-[11%]" />
          <col className="w-[13%]" />
        </colgroup>
        <thead>
          <tr className="border-b-2 border-brand-200 text-left text-slate-700">
            <th scope="col" className="px-2 py-2 font-semibold">
              #
            </th>
            <th scope="col" className="px-2 py-2 font-semibold">
              {unit}
            </th>
            <th scope="col" className="px-2 py-2 font-semibold">
              กลุ่ม
            </th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">
              ผู้รับบริการ
            </th>
            {PROVINCE_WAITS.map((w) => (
              <th key={w.key} scope="col" className="px-2 py-2 text-right font-semibold">
                {w.label}
              </th>
            ))}
            <th scope="col" className="px-2 py-2 text-right font-semibold">
              รวม
            </th>
            <th scope="col" className="px-2 py-2 font-semibold">
              <span className="sr-only">สัดส่วนเวลารอ</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-brand-100">
          <tr className="bg-brand-50">
            <td className="px-2 py-2 align-top" />
            <th scope="row" className="px-2 py-2 text-left align-top font-semibold">
              {totalLabel}
              <span className="block text-xs font-normal text-slate-600">{fmtNum(view.total.days)} วัน</span>
              <DaysNote row={view.total} />
            </th>
            <ValueCells row={view.total} max={max} />
          </tr>
          {view.rows.map((row, i) => {
            const cells = (
              <>
                <td className="px-2 py-2 align-top text-slate-500 tabular-nums">{i + 1}</td>
                <th scope="row" className="px-2 py-2 text-left align-top font-medium">
                  {view.month ? (
                    rowName(view, row.key)
                  ) : (
                    <>
                      <Link
                        href={provinceHref({ shift: view.shift, month: row.key })}
                        className="text-brand-700 underline-offset-2 hover:underline"
                      >
                        {rowName(view, row.key)}
                      </Link>
                      <span className="block text-xs font-normal text-slate-600">{fmtNum(row.days)} วัน</span>
                      <DaysNote row={row} />
                    </>
                  )}
                </th>
                <ValueCells row={row} max={max} />
              </>
            );
            return view.month ? (
              <tr key={row.key}>{cells}</tr>
            ) : (
              <ProvinceRowLink key={row.key} href={provinceHref({ shift: view.shift, month: row.key })}>
                {cells}
              </ProvinceRowLink>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Phones and tablets: one card per row with a small table of the five groups. */
function ProvinceCard({ view, row, index, max }: { view: View; row: ProvinceRow; index: number | null; max: number }) {
  const isTotal = index === null;
  const name = isTotal ? (view.month ? "รวมทั้งเดือน" : "รวมทุกเดือน") : rowName(view, row.key);
  const href = !isTotal && !view.month ? provinceHref({ shift: view.shift, month: row.key }) : null;
  const body = (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {index !== null ? <span className="mr-1.5 text-xs font-normal text-slate-500">{index}</span> : null}
          {href ? (
            <Link href={href} className="text-brand-700 underline underline-offset-2">
              {name}
            </Link>
          ) : (
            name
          )}
        </h3>
        {view.month && !isTotal ? null : (
          <span className="text-xs text-slate-600">
            {fmtNum(row.days)} วัน
            <DaysNote row={row} />
          </span>
        )}
      </div>
      <table className="mt-2 w-full table-fixed text-xs">
        <colgroup>
          <col className="w-[24%]" />
          <col className="w-[13%]" />
          <col className="w-[15%]" />
          <col className="w-[15%]" />
          <col className="w-[15%]" />
          <col className="w-[18%]" />
        </colgroup>
        <thead>
          <tr className="text-right text-slate-600">
            <th scope="col" className="py-1 text-left font-medium">
              กลุ่ม
            </th>
            <th scope="col" className="py-1 font-medium">
              คน
            </th>
            <th scope="col" className="py-1 font-medium">
              คัดกรอง
            </th>
            <th scope="col" className="py-1 font-medium">
              แพทย์
            </th>
            <th scope="col" className="py-1 font-medium">
              รับยา
            </th>
            <th scope="col" className="py-1 font-medium">
              รวม
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-brand-100">
          {PROVINCE_GROUPS.map((g) => {
            const cell = row.cells[g.key];
            const state = cellState(cell);
            const verdict = verdictOf(cell.total);
            const num = (v: number | null) =>
              state === "suppressed" ? SUPPRESSED_TEXT : v === null ? "-" : fmtMin1(v);
            return (
              <tr key={g.key} className={`text-right tabular-nums ${g.key === "total" ? "font-semibold" : ""}`}>
                <th scope="row" className="py-1 text-left font-normal" title={g.label}>
                  {SHORT_GROUP_LABELS[g.key]}
                </th>
                <td className="py-1">{cell.n === null ? SUPPRESSED_TEXT : fmtNum(cell.n)}</td>
                {PROVINCE_WAITS.map((w) => (
                  <td key={w.key} className="py-1">
                    {num(cell[w.key])}
                  </td>
                ))}
                <td className="py-1">
                  {state === "ok" && cell.total !== null ? (
                    <span
                      className={`rounded px-1 font-semibold ${
                        verdict === "pass" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
                      }`}
                    >
                      {fmtMin1(cell.total)}
                      <span className="sr-only">{verdict === "pass" ? " ไม่เกินเกณฑ์" : " เกินเกณฑ์"}</span>
                    </span>
                  ) : (
                    num(null)
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mt-2">
        <WaitBar cell={row.cells.total} max={max} />
      </div>
    </>
  );
  const className = `rounded-md border p-3 ${isTotal ? "border-brand-200 bg-brand-50" : "border-brand-100"}`;
  return href ? (
    <ProvinceCardLink href={href} className={className}>
      {body}
    </ProvinceCardLink>
  ) : (
    <li className={className}>{body}</li>
  );
}

/** Notes below the table: whose figures these are, the definitions, coverage and suppression. */
function Notes({ view }: { view: View }) {
  const total = view.total.cells.total;
  const anySuppressed = [view.total, ...view.rows].some((r) => PROVINCE_GROUPS.some((g) => r.cells[g.key].suppressed));
  return (
    <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">
      <li>
        ตัวเลขของโรงพยาบาลเอง คำนวณจากข้อมูล HOSxP โดยระบบนี้ จัดกลุ่มตามแบบหน้ารายงานของจังหวัด
        จึงอาจต่างจากตัวเลขบนเว็บไซต์ของจังหวัด{" "}
        <a
          href={PROVINCE_SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 text-brand-700 underline underline-offset-2"
        >
          ดูหน้าของจังหวัด
          <ExternalLink size={12} aria-hidden />
        </a>
      </li>
      <li>
        รอคัดกรอง = ลงทะเบียน → เริ่มซักประวัติ, รอพบแพทย์ = ซักประวัติเสร็จ → แพทย์เริ่มตรวจ, รอรับยา = แพทย์ตรวจเสร็จ →
        ส่งมอบยา รวม = ผลบวกของสามช่วง (ไม่รวมเวลาซักประวัติและเวลาตรวจ) เทียบเกณฑ์ไม่เกิน {PROVINCE_TARGET_MINUTES} นาที
        โดยตัดสินจากค่าที่แสดง (ทศนิยม 1 ตำแหน่ง): สีเขียว = ไม่เกิน สีแดง = เกิน
      </li>
      <li>
        ค่าเฉลี่ยถ่วงตามจำนวนผู้รับบริการ (ผลรวมวินาทีของทุกวัน ÷ จำนวนคน) แต่ละช่องปัดเศษแยกกัน รวมจึงอาจต่างจาก
        ผลบวกของสามช่องที่แสดง 0.1 นาที
      </li>
      <li>
        นัด = ประเภทการมาเป็นมาตามนัด (ovstist 02) มาเอง = ประเภทอื่นหรือไม่ระบุ มี LAB/X-RAY/ตรวจพิเศษ (LX) =
        มีสั่งแลปอย่างน้อย 1 รายการ หรือ X-ray ที่ไม่ถูกยกเลิก หรือค่าตรวจพิเศษ (หมวดรายได้ 09) อย่างใดอย่างหนึ่ง
        เช้า = ลงทะเบียนก่อน 12:00 น. บ่าย = ตั้งแต่ 12:00 น.
      </li>
      <li>
        ผู้รับบริการ = ผู้ป่วยนอกทั้งโรงพยาบาลที่แพทย์ตรวจและมีเวลาครบทุกขั้นตอน (ลงทะเบียนจนรับยา เรียงตามลำดับ
        แต่ละขั้นตอนไม่เกิน 480 นาที ไม่รวม ER และบริการนอกสถานที่) นับตามการมารับบริการ (visit)
        {total.n !== null && total.seen > 0
          ? ` ในตารางนี้ใช้คิดได้ ${fmtNum(total.n)} จากผู้ที่พบแพทย์ ${fmtNum(total.seen)} คน`
          : null}{" "}
        ชี้ที่จำนวนเพื่อดูจำนวนผู้ที่พบแพทย์ของแต่ละกลุ่ม
      </li>
      <li>
        แสดงเฉพาะวันที่ปิดยอดแล้วและคำนวณกลุ่มแล้ว ไม่รวมวันนี้ ย้อนหลังไม่เกิน {PROVINCE_MAX_MONTHS} เดือน
      </li>
      {anySuppressed ? <li>{SUPPRESSED_NOTE}</li> : null}
    </ul>
  );
}

/** The whole tab below the page heading. */
export function ProvinceView({ view }: { view: View }) {
  const all = [view.total, ...view.rows];
  const totals = all.flatMap((r) => PROVINCE_GROUPS.map((g) => r.cells[g.key])).map((c) =>
    cellState(c) === "ok" ? (c.total ?? 0) : 0,
  );
  const max = niceMax(Math.max(PROVINCE_TARGET_MINUTES * 1.25, ...totals));
  const monthOptions = [
    { value: "all", label: "ทุกเดือน", href: provinceHref({ shift: view.shift, month: null }) },
    ...view.months.map((m) => ({
      value: m.month,
      label: fmtThaiMonth(m.month),
      href: provinceHref({ shift: view.shift, month: m.month }),
    })),
  ];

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
                  href={provinceHref({ shift: p.key, month: view.month })}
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
          <ProvinceMonthSelect value={view.month ?? "all"} options={monthOptions} />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          {view.month ? (
            <Link
              href={provinceHref({ shift: view.shift, month: null })}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs hover:bg-brand-50"
            >
              <ArrowLeft size={14} aria-hidden />
              กลับ
            </Link>
          ) : null}
          <nav aria-label="ตำแหน่ง" className="flex items-center gap-1.5">
            {view.month ? (
              <>
                <Link href={provinceHref({ shift: view.shift, month: null })} className="text-brand-700 hover:underline">
                  ภาพรวม
                </Link>
                <span aria-hidden className="text-slate-400">
                  ›
                </span>
                <span aria-current="page" className="font-semibold">
                  {fmtThaiMonth(view.month)}
                </span>
              </>
            ) : (
              <span aria-current="page" className="font-semibold">
                ภาพรวม
              </span>
            )}
          </nav>
          <span className="text-xs text-slate-500">
            {view.month ? "รายวัน" : "รายเดือน (เลือกเดือนเพื่อดูรายวัน)"}
          </span>
        </div>

        <ProvinceTable view={view} max={max} />
        <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
          <ProvinceCard view={view} row={view.total} index={null} max={max} />
          {view.rows.map((row, i) => (
            <ProvinceCard key={row.key} view={view} row={row} index={i + 1} max={max} />
          ))}
        </ul>
        <p className="text-xs text-slate-600 lg:hidden">
          LX = มี LAB/X-RAY/ตรวจพิเศษ · แถบใต้การ์ดคือเวลารวมของทุกกลุ่ม
        </p>
        <Legend max={max} />
        <Notes view={view} />
        <p className="text-xs text-slate-500">
          ข้อมูลตั้งแต่ {fmtThaiDate(view.firstDay)} ถึงวันที่ {fmtThaiDate(view.lastDay)}
        </p>
      </div>
    </Card>
  );
}

import Link from "next/link";
import {
  PROVINCE_MEASURES,
  PROVINCE_TXT_GROUPS,
  PROVINCIAL_PERIODS,
  type ProvinceRow,
  type ProvinceView as View,
} from "@/lib/opd/province-types";
import { fmtNum } from "../../format";
import { inputClass } from "../../ui";
import { SUPPRESSED_TEXT, fmtThaiMonth } from "../history/historyFormat";
import { ProvinceMonthSelect } from "./ProvinceClient";
import { fmtAvg, provinceHref, rangeHref, rangeLabel, verdictOf } from "./provinceFormat";

const cell = "px-2 py-1 text-right tabular-nums";

/** The five group lines of one row (a spclty or all of them), under its header line. */
function RowBlock({ row, label }: { row: ProvinceRow; label: string }) {
  return (
    <tbody className="divide-y divide-brand-100 border-t border-brand-200">
      <tr className="bg-brand-50">
        <th scope="colgroup" colSpan={6} className="px-2 py-1.5 text-left text-sm font-semibold">
          {label}
        </th>
      </tr>
      {PROVINCE_TXT_GROUPS.map((g) => {
        const c = row.cells[g.key];
        const strong = g.key === "total" ? "font-semibold" : "";
        return (
          <tr key={g.key} className={strong}>
            <th scope="row" className="px-2 py-1 pl-4 text-left font-normal">
              {g.label}
            </th>
            <td className={cell}>{c.visits === null ? SUPPRESSED_TEXT : fmtNum(c.visits)}</td>
            {PROVINCE_MEASURES.map((m) => {
              const v = c.measures[m.key];
              if (v.suppressed) return <td key={m.key} className={`${cell} text-slate-500`}>{SUPPRESSED_TEXT}</td>;
              if (v.avg === null) return <td key={m.key} className={`${cell} text-slate-500`}>-</td>;
              const red = m.key === "total" && verdictOf(v.avg) === "fail";
              return (
                <td key={m.key} className={`${cell} ${red ? "text-red-600" : ""}`}>
                  {fmtAvg(v.avg)}
                </td>
              );
            })}
          </tr>
        );
      })}
    </tbody>
  );
}

/** The one table: "ทุกสาขา" first, then one block per spclty. */
function ProvinceTable({ view }: { view: View }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] border-collapse text-xs">
        <caption className="sr-only">
          ระยะเวลารอคอยแผนกผู้ป่วยนอก {rangeLabel(view.range)} ช่วง {PROVINCIAL_PERIODS.find((p) => p.key === view.shift)?.label}
        </caption>
        <thead>
          <tr className="text-right text-slate-700">
            <th scope="col" className="px-2 py-1.5 text-left font-semibold">
              กลุ่ม
            </th>
            <th scope="col" className="px-2 py-1.5 font-semibold">
              จำนวน (คน)
            </th>
            {PROVINCE_MEASURES.map((m) => (
              <th key={m.key} scope="col" className="px-2 py-1.5 font-semibold">
                {m.label} (นาที)
              </th>
            ))}
          </tr>
        </thead>
        <RowBlock row={view.total} label="ทุกสาขา" />
        {view.rows.map((row) => (
          <RowBlock key={row.key} row={row} label={row.name} />
        ))}
      </table>
    </div>
  );
}

/** The date range form (GET, no script needed): the range of the data only. */
function RangeForm({ view }: { view: View }) {
  const dateClass = inputClass.replace("w-full", "w-auto");
  return (
    <form action="/opd/province" method="get" className="flex flex-wrap items-end gap-2 text-xs text-slate-700">
      {view.shift !== "all" ? <input type="hidden" name="shift" value={view.shift} /> : null}
      <label className="flex items-center gap-1">
        ตั้งแต่
        <input type="date" name="from" required defaultValue={view.range.from} min={view.firstDay} max={view.lastDay} className={dateClass} />
      </label>
      <label className="flex items-center gap-1">
        ถึง
        <input type="date" name="to" required defaultValue={view.range.to} min={view.firstDay} max={view.lastDay} className={dateClass} />
      </label>
      <button type="submit" className="rounded-md border border-brand-200 bg-surface px-3 py-1.5 hover:bg-brand-50">
        แสดง
      </button>
    </form>
  );
}

/** The date controls, the shift filter and the table, below the page heading. */
export function ProvinceView({ view }: { view: View }) {
  const monthOptions = view.months.map((m) => ({
    value: m.month,
    label: `${fmtThaiMonth(m.month)} (${fmtNum(m.days)} วัน)`,
    href: provinceHref({ shift: view.shift, month: m.month }),
  }));
  return (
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
                className={`border-l border-brand-200 px-4 py-1.5 text-xs first:border-l-0 ${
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
      <h2 className="text-sm font-semibold">{rangeLabel(view.range)}</h2>
      <ProvinceTable view={view} />
    </div>
  );
}

"use client";

import { useState } from "react";
import {
  PROVINCIAL_PERIODS,
  PROVINCIAL_ROWS,
  PROVINCIAL_TARGET_MINUTES,
  type HistoryProvincial as Provincial,
  type ProvincialCell,
  type ProvincialPeriodKey,
} from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { Card, Chip } from "../../ui";
import {
  PROVINCIAL_NOTES,
  PROVINCIAL_VERDICT_TEXT,
  PROVINCIAL_WAIT_KEYS,
  PROVINCIAL_WAIT_LABELS,
  SUPPRESSED_NOTE,
  SUPPRESSED_TEXT,
  fmtMin1,
  hoursText1,
  niceMax,
  provincialCountNote,
  provincialDaysNote,
  provincialLeftOutNote,
  provincialState,
  provincialVerdict,
} from "./historyFormat";

/** Colours of the three waits (bar and legend), in PROVINCIAL_WAIT_KEYS order. */
const WAIT_COLORS = ["bg-sky-400", "bg-brand-500", "bg-amber-400"] as const;

const numCell = "px-1.5 py-2 text-right tabular-nums";

/** "63.1" with "(1 ชม. 3 นาที)" below from 60 minutes on; "-" without a value. */
function Minutes({ value, strong = false, unit = false }: { value: number | null; strong?: boolean; unit?: boolean }) {
  if (value === null) return <span className="text-slate-600">-</span>;
  const long = hoursText1(value);
  return (
    <>
      <span className={strong ? "font-bold text-brand-700" : undefined}>{fmtMin1(value)}</span>
      {unit ? <span className="text-xs font-normal text-slate-600"> นาที</span> : null}
      {long ? <span className="block text-xs font-normal text-slate-600">({long})</span> : null}
    </>
  );
}

/** Text badge against the target (never colour alone). */
function VerdictBadge({ total }: { total: number | null }) {
  const v = provincialVerdict(total);
  if (v === null) return null;
  return (
    <span
      className={`mt-0.5 inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium ${
        v === "pass" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
      }`}
    >
      {PROVINCIAL_VERDICT_TEXT[v]}
    </span>
  );
}

/** Stacked bar of the three waits with a marker at the target; decorative (the values are in text). */
function WaitBar({ cell, max }: { cell: ProvincialCell; max: number }) {
  if (provincialState(cell) !== "ok") return <div className="h-3" aria-hidden />;
  const pct = (v: number | null) => `${(Math.max(0, v ?? 0) / max) * 100}%`;
  return (
    <div className="relative h-3 w-full rounded bg-slate-100" aria-hidden>
      <div className="absolute inset-y-0 left-0 flex w-full overflow-hidden rounded">
        {PROVINCIAL_WAIT_KEYS.map((k, i) => (
          <div key={k} className={WAIT_COLORS[i]} style={{ width: pct(cell[k]) }} />
        ))}
      </div>
      <div
        className="absolute -inset-y-1 w-0.5 bg-red-700"
        style={{ left: `calc(${(PROVINCIAL_TARGET_MINUTES / max) * 100}% - 1px)` }}
      />
    </div>
  );
}

function Legend({ max }: { max: number }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700" aria-hidden>
      {PROVINCIAL_WAIT_KEYS.map((k, i) => (
        <span key={k} className="inline-flex items-center gap-1">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${WAIT_COLORS[i]}`} />
          {PROVINCIAL_WAIT_LABELS[k]}
        </span>
      ))}
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-3 w-0.5 bg-red-700" />
        เกณฑ์ {PROVINCIAL_TARGET_MINUTES} นาที
      </span>
      <span>แถบเต็ม = {fmtNum(max)} นาที</span>
    </div>
  );
}

/** n with the visits seen below; hidden shows only the visits seen. */
function Count({ cell, unit = false }: { cell: ProvincialCell; unit?: boolean }) {
  return (
    <>
      <span className="block font-semibold tabular-nums">
        {cell.n === null ? SUPPRESSED_TEXT : fmtNum(cell.n)}
        {unit && cell.n !== null ? " ราย" : null}
      </span>
      <span className="block text-xs font-normal text-slate-600">จาก {fmtNum(cell.seen)} ที่พบแพทย์</span>
    </>
  );
}

/** The value cells of one table row (or the text why there is none). */
function RowCells({ cell, max }: { cell: ProvincialCell; max: number }) {
  const state = provincialState(cell);
  return (
    <>
      <td className={numCell}>
        <Count cell={cell} />
      </td>
      {state === "ok" ? (
        <>
          {PROVINCIAL_WAIT_KEYS.map((k) => (
            <td key={k} className={numCell}>
              <Minutes value={cell[k]} />
            </td>
          ))}
          <td className={`${numCell} bg-brand-50`}>
            <Minutes value={cell.total} strong />
            <span className="block">
              <VerdictBadge total={cell.total} />
            </span>
          </td>
        </>
      ) : (
        <td colSpan={4} className="px-1.5 py-2 text-center text-slate-600">
          {state === "suppressed" ? SUPPRESSED_TEXT : "ไม่มีผู้ป่วยที่มีเวลาครบทุกขั้นตอน"}
        </td>
      )}
      <td className="px-1.5 py-2 align-middle">
        <WaitBar cell={cell} max={max} />
      </td>
    </>
  );
}

/** One group as a card (phones and tablets). */
function GroupCard({ label, cell, max, total = false }: { label: string; cell: ProvincialCell; max: number; total?: boolean }) {
  const state = provincialState(cell);
  return (
    <li className={`rounded-md border p-3 ${total ? "border-brand-200 bg-brand-50" : "border-brand-100"}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={`text-sm ${total ? "font-bold" : "font-semibold"}`}>{label}</h3>
        <span className="text-right text-sm">
          <Count cell={cell} unit />
        </span>
      </div>
      {state === "ok" ? (
        <>
          <dl className="mt-1 divide-y divide-brand-100 text-sm">
            {PROVINCIAL_WAIT_KEYS.map((k) => (
              <div key={k} className="flex items-baseline justify-between gap-3 py-1">
                <dt>{PROVINCIAL_WAIT_LABELS[k]}</dt>
                <dd className="text-right tabular-nums">
                  <Minutes value={cell[k]} unit />
                </dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 py-1.5 font-bold">
              <dt>รวม</dt>
              <dd className="text-right tabular-nums">
                <Minutes value={cell.total} strong unit />
                <span className="block">
                  <VerdictBadge total={cell.total} />
                </span>
              </dd>
            </div>
          </dl>
          <div className="mt-1">
            <WaitBar cell={cell} max={max} />
          </div>
        </>
      ) : (
        <p className="mt-1 text-sm text-slate-600">
          {state === "suppressed" ? SUPPRESSED_TEXT : "ไม่มีผู้ป่วยที่มีเวลาครบทุกขั้นตอน"}
        </p>
      )}
    </li>
  );
}

/**
 * "แบบจังหวัด": the four provincial groups and their total for the selected period, with the
 * period buttons ทั้งวัน / เช้า / บ่าย (all three tables come with the page: no request).
 */
export function HistoryProvincial({ data, daysWithData }: { data: Provincial; daysWithData: number }) {
  const [period, setPeriod] = useState<ProvincialPeriodKey>("all");
  const table = data.periods[period];
  const cells = [...PROVINCIAL_ROWS.map((r) => table.rows[r.key]), table.total];
  const totals = cells.map((c) => (provincialState(c) === "ok" ? (c.total ?? 0) : 0));
  const max = niceMax(Math.max(PROVINCIAL_TARGET_MINUTES * 1.25, ...totals));
  const daysNote = provincialDaysNote(daysWithData, data.daysWithGroups);
  const anySuppressed = cells.some((c) => c.suppressed);
  const count = provincialCountNote(table.total);
  const periodLabel = PROVINCIAL_PERIODS.find((p) => p.key === period)?.label ?? "";

  return (
    <Card title="แบบจังหวัด">
      <p className="mb-2 text-sm text-slate-700">
        เวลารอเฉลี่ย (นาที) ของผู้ป่วยนอกทั้งโรงพยาบาล แยกตามกลุ่มแบบรายงานของจังหวัด เทียบกับเกณฑ์รวมไม่เกิน{" "}
        {PROVINCIAL_TARGET_MINUTES} นาที
      </p>
      {data.daysWithGroups === 0 ? (
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ยังไม่คำนวณ: ช่วงนี้ยังไม่มีวันที่คำนวณตารางแบบจังหวัด (มีข้อมูล {fmtNum(daysWithData)} วัน)
        </p>
      ) : (
        <>
          <div role="group" aria-label="ช่วงเวลาที่มาลงทะเบียน" className="mb-3 flex flex-wrap gap-1">
            {PROVINCIAL_PERIODS.map((p) => (
              <Chip key={p.key} active={period === p.key} onClick={() => setPeriod(p.key)}>
                {p.label}
              </Chip>
            ))}
          </div>
          {/* Wide screens: table. display:none removes the other layout from assistive technology. */}
          <div className="hidden lg:block">
            <table className="w-full table-fixed border-collapse text-sm">
              <caption className="sr-only">
                เวลารอเฉลี่ยแบบจังหวัด ช่วง{periodLabel} (นาที) เกณฑ์รวมไม่เกิน {PROVINCIAL_TARGET_MINUTES} นาที
              </caption>
              <colgroup>
                <col className="w-[22%]" />
                <col className="w-[12%]" />
                <col className="w-[10%]" />
                <col className="w-[10%]" />
                <col className="w-[10%]" />
                <col className="w-[12%]" />
                <col className="w-[24%]" />
              </colgroup>
              <thead>
                <tr className="border-b-2 border-brand-200 text-slate-700">
                  <th scope="col" className="px-1.5 py-2 text-left align-bottom font-semibold">
                    กลุ่ม
                  </th>
                  <th scope="col" className="px-1.5 py-2 text-right align-bottom font-semibold">
                    ผู้รับบริการ
                    <span className="block text-xs font-normal text-slate-600">(ราย)</span>
                  </th>
                  {PROVINCIAL_WAIT_KEYS.map((k) => (
                    <th key={k} scope="col" className="px-1.5 py-2 text-right align-bottom font-semibold">
                      {PROVINCIAL_WAIT_LABELS[k]}
                      <span className="block text-xs font-normal text-slate-600">(นาที)</span>
                    </th>
                  ))}
                  <th scope="col" className="px-1.5 py-2 text-right align-bottom font-bold">
                    รวม
                    <span className="block text-xs font-normal text-slate-600">(นาที)</span>
                  </th>
                  <th scope="col" className="px-1.5 py-2 text-left align-bottom font-semibold">
                    สัดส่วนเวลารอ
                    <span className="block text-xs font-normal text-slate-600">(เส้นแดง = {PROVINCIAL_TARGET_MINUTES} นาที)</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {PROVINCIAL_ROWS.map((r) => (
                  <tr key={r.key}>
                    <th scope="row" className="px-1.5 py-2 text-left font-medium">
                      {r.label}
                    </th>
                    <RowCells cell={table.rows[r.key]} max={max} />
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-brand-200 bg-brand-50 font-semibold">
                  <th scope="row" className="px-1.5 py-2 text-left font-bold">
                    รวม
                  </th>
                  <RowCells cell={table.total} max={max} />
                </tr>
              </tfoot>
            </table>
          </div>
          {/* Phones and tablets: one card per group. */}
          <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
            {PROVINCIAL_ROWS.map((r) => (
              <GroupCard key={r.key} label={r.label} cell={table.rows[r.key]} max={max} />
            ))}
            <GroupCard label="รวม" cell={table.total} max={max} total />
          </ul>
          <Legend max={max} />
        </>
      )}
      {daysNote && data.daysWithGroups > 0 ? (
        <p role="note" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {daysNote}
        </p>
      ) : null}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-700">
        {data.daysWithGroups > 0 && count ? <li>{count}</li> : null}
        {data.daysWithGroups > 0 ? <li>{provincialLeftOutNote(table.total)}</li> : null}
        {PROVINCIAL_NOTES.map((n) => (
          <li key={n}>{n}</li>
        ))}
        {anySuppressed ? <li>{SUPPRESSED_NOTE}</li> : null}
      </ul>
    </Card>
  );
}

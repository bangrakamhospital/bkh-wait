"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { HistoryMode } from "@/lib/opd/history-types";
import { Card, buttonClass, buttonGhostClass, inputClass } from "../../ui";
import {
  FILTER_INDENT,
  FILTER_LABEL,
  FILTER_ROW,
  FilterRow,
  StepsFilterRows,
  stepsFilterHref,
  type StepsChoice,
} from "./HistoryStepsFilter";
import {
  THAI_MONTHS,
  addDays,
  clampIso,
  daysInclusive,
  fiscalYearOf,
  fmtThaiDate,
  fmtThaiMonth,
} from "./historyFormat";

const MAX_RANGE_DAYS = 366;

const MODES: { mode: HistoryMode; label: string }[] = [
  { mode: "day", label: "วัน" },
  { mode: "range", label: "ช่วงวันที่" },
  { mode: "month", label: "เดือน" },
  { mode: "fy", label: "ปีงบประมาณ" },
  { mode: "year", label: "ปีปฏิทิน" },
];

type Props = {
  mode: HistoryMode;
  from: string;
  to: string;
  minDate: string;
  maxDate: string;
  /** Raw ?clinic= value, kept when the period changes. */
  clinic: string | null;
  /**
   * The steps filter (?shift= / ?group=) of the page: shown below the period and kept when the period
   * changes. null (nothing to filter, e.g. an invalid period): the filter rows are left out.
   */
  stepsFilter?: StepsChoice | null;
  /** The page's period and ?clinic= parameters, kept when the filter changes. */
  linkQuery?: string;
};

const prevMonth = (ym: string): string => {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/**
 * Period picker and, below it, the filter of the service steps; the URL is the state. All date
 * arithmetic is UTC / string based. Mount with a key of the period and the filter.
 */
export function HistoryPeriodPicker({
  mode: initialMode,
  from,
  to,
  minDate,
  maxDate,
  clinic,
  stepsFilter = null,
  linkQuery = "",
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<HistoryMode>(initialMode);
  const [date, setDate] = useState(clampIso(to, minDate, maxDate));
  const [rangeFrom, setRangeFrom] = useState(clampIso(from, minDate, maxDate));
  const [rangeTo, setRangeTo] = useState(clampIso(to, minDate, maxDate));
  const [month, setMonth] = useState(clampIso(to, minDate, maxDate).slice(0, 7));
  const [fy, setFy] = useState(fiscalYearOf(clampIso(to, minDate, maxDate)));
  const [year, setYear] = useState(Number(clampIso(to, minDate, maxDate).slice(0, 4)) + 543);
  // The pressed filter button shows the choice until the page of the new filter arrives.
  const [choice, setChoice] = useState<StepsChoice | null>(stepsFilter);

  const minMonth = minDate.slice(0, 7);
  const maxMonth = maxDate.slice(0, 7);
  const minYearBE = Number(minDate.slice(0, 4)) + 543;
  const maxYearBE = Number(maxDate.slice(0, 4)) + 543;
  const fyList = range(fiscalYearOf(minDate), fiscalYearOf(maxDate));
  const yearList = range(minYearBE, maxYearBE);
  const monthYearList = yearList; // Buddhist era years of the month selector
  const monthYear = Number(month.slice(0, 4)) + 543;
  const monthNo = Number(month.slice(5, 7));
  const monthsOfYear = range(1, 12).filter((m) => {
    const ym = `${monthYear - 543}-${String(m).padStart(2, "0")}`;
    return ym >= minMonth && ym <= maxMonth;
  });

  const go = (params: Record<string, string>) => {
    const q = new URLSearchParams(params);
    if (clinic) q.set("clinic", clinic);
    if (choice && choice.shift !== "all") q.set("shift", choice.shift);
    if (choice && choice.group !== "all") q.set("group", choice.group);
    startTransition(() => router.push(`/opd/history?${q.toString()}`));
  };

  const goFilter = (next: StepsChoice) => {
    if (choice && next.shift === choice.shift && next.group === choice.group) return;
    setChoice(next);
    startTransition(() => router.push(stepsFilterHref(linkQuery, next), { scroll: false }));
  };

  const goMode = (m: HistoryMode, over: Partial<{ month: string; fy: number; year: number }> = {}) => {
    const mo = over.month ?? month;
    const f = over.fy ?? fy;
    const y = over.year ?? year;
    if (m === "month") go({ mode: "month", month: mo });
    else if (m === "fy") go({ mode: "fy", y: String(f) });
    else if (m === "year") go({ mode: "year", y: String(y) });
  };

  const pickMode = (m: HistoryMode) => {
    setMode(m);
    // Month / fiscal year / calendar year are always valid, so they apply at once;
    // day and range wait for the button.
    if (m === "month" || m === "fy" || m === "year") goMode(m);
  };

  const setMonthYear = (be: number) => {
    const y = be - 543;
    const candidate = `${y}-${String(monthNo).padStart(2, "0")}`;
    const lo = `${y}-01` < minMonth ? minMonth : `${y}-01`;
    const hi = `${y}-12` > maxMonth ? maxMonth : `${y}-12`;
    const next = candidate < lo ? lo : candidate > hi ? hi : candidate;
    setMonth(next);
    go({ mode: "month", month: next });
  };

  const setMonthNo = (m: number) => {
    const next = `${month.slice(0, 4)}-${String(m).padStart(2, "0")}`;
    setMonth(next);
    go({ mode: "month", month: next });
  };

  const onFrom = (v: string) => {
    if (!v) return;
    const f = clampIso(v, minDate, maxDate);
    setRangeFrom(f);
    let t = rangeTo;
    if (t < f) t = f;
    const limit = addDays(f, MAX_RANGE_DAYS - 1);
    if (t > limit) t = limit > maxDate ? maxDate : limit;
    setRangeTo(t);
  };
  const onTo = (v: string) => {
    if (!v) return;
    setRangeTo(clampIso(v, minDate, maxDate));
  };

  const rangeDays = daysInclusive(rangeFrom, rangeTo);
  const rangeError =
    rangeTo < rangeFrom
      ? "วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น"
      : rangeDays > MAX_RANGE_DAYS
        ? `เลือกได้ไม่เกิน ${MAX_RANGE_DAYS} วัน`
        : null;
  const rangeMax = (() => {
    const lim = addDays(rangeFrom, MAX_RANGE_DAYS - 1);
    return lim > maxDate ? maxDate : lim;
  })();

  const lastMonth = maxMonth;
  const prevMonthValue = prevMonth(maxMonth);
  const canPrevMonth = prevMonthValue >= minMonth;

  const label = "mb-1 block text-xs font-medium text-slate-700";

  return (
    <Card
      title={stepsFilter ? "เลือกช่วงเวลาและตัวกรอง" : "เลือกช่วงเวลา"}
      action={
        pending ? (
          <span role="status" className="inline-flex items-center gap-1 text-xs text-slate-600">
            <Loader2 size={14} className="animate-spin" aria-hidden /> กำลังโหลดข้อมูล...
          </span>
        ) : null
      }
    >
      <div className="space-y-3">
        <FilterRow id="hist-mode" label="ช่วงเวลา">
          {MODES.map((m) => (
            <button
              key={m.mode}
              type="button"
              aria-pressed={mode === m.mode}
              disabled={pending}
              onClick={() => pickMode(m.mode)}
              className={`rounded-full border px-3 py-1 text-xs disabled:opacity-50 ${
                mode === m.mode
                  ? "border-brand-600 bg-brand-600 text-white"
                  : "border-slate-300 bg-surface hover:bg-brand-50"
              }`}
            >
              {m.label}
            </button>
          ))}
        </FilterRow>

        <div className={FILTER_INDENT}>
          {mode === "day" ? (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                go({ mode: "day", date });
              }}
            >
              <div>
                <label htmlFor="hist-date" className={label}>
                  วันที่
                </label>
                <input
                  id="hist-date"
                  type="date"
                  className={`${inputClass} w-44`}
                  min={minDate}
                  max={maxDate}
                  value={date}
                  onChange={(e) => e.target.value && setDate(clampIso(e.target.value, minDate, maxDate))}
                />
              </div>
              <p className="pb-1 text-sm text-slate-700">วันที่เลือก: {fmtThaiDate(date)}</p>
              <button type="submit" className={buttonClass} disabled={pending}>
                แสดงข้อมูล
              </button>
            </form>
          ) : null}

          {mode === "range" ? (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!rangeError) go({ mode: "range", from: rangeFrom, to: rangeTo });
              }}
            >
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="hist-from" className={label}>
                    ตั้งแต่วันที่
                  </label>
                  <input
                    id="hist-from"
                    type="date"
                    className={`${inputClass} w-44`}
                    min={minDate}
                    max={maxDate}
                    value={rangeFrom}
                    onChange={(e) => onFrom(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="hist-to" className={label}>
                    ถึงวันที่
                  </label>
                  <input
                    id="hist-to"
                    type="date"
                    className={`${inputClass} w-44`}
                    min={rangeFrom}
                    max={rangeMax}
                    value={rangeTo}
                    onChange={(e) => onTo(e.target.value)}
                  />
                </div>
                <button type="submit" className={buttonClass} disabled={pending || rangeError !== null}>
                  แสดงข้อมูล
                </button>
              </div>
              <p className="text-sm text-slate-700">
                ช่วงที่เลือก: {fmtThaiDate(rangeFrom)} - {fmtThaiDate(rangeTo)}
                {rangeError ? null : ` (${rangeDays.toLocaleString("th-TH")} วัน)`}
              </p>
              <p className="text-xs text-slate-500">เลือกได้ไม่เกิน {MAX_RANGE_DAYS} วัน</p>
              {rangeError ? (
                <p role="alert" className="text-xs text-red-800">
                  {rangeError}
                </p>
              ) : null}
            </form>
          ) : null}

          {mode === "month" ? (
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="hist-month" className={label}>
                  เดือน
                </label>
                <select
                  id="hist-month"
                  className={`${inputClass} w-40`}
                  value={monthNo}
                  disabled={pending}
                  onChange={(e) => setMonthNo(Number(e.target.value))}
                >
                  {monthsOfYear.map((m) => (
                    <option key={m} value={m}>
                      {THAI_MONTHS[m - 1]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="hist-month-year" className={label}>
                  ปี (พ.ศ.)
                </label>
                <select
                  id="hist-month-year"
                  className={`${inputClass} w-28`}
                  value={monthYear}
                  disabled={pending}
                  onChange={(e) => setMonthYear(Number(e.target.value))}
                >
                  {monthYearList.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}

          {mode === "fy" ? (
            <div className="max-w-60">
              <label htmlFor="hist-fy" className={label}>
                ปีงบประมาณ (พ.ศ.) 1 ต.ค. - 30 ก.ย.
              </label>
              <select
                id="hist-fy"
                className={`${inputClass} w-32`}
                value={fy}
                disabled={pending}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setFy(v);
                  goMode("fy", { fy: v });
                }}
              >
                {fyList.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {mode === "year" ? (
            <div className="max-w-60">
              <label htmlFor="hist-year" className={label}>
                ปีปฏิทิน (พ.ศ.)
              </label>
              <select
                id="hist-year"
                className={`${inputClass} w-32`}
                value={year}
                disabled={pending}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setYear(v);
                  goMode("year", { year: v });
                }}
              >
                {yearList.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <div className={FILTER_ROW}>
          <span id="hist-shortcuts" className={FILTER_LABEL}>
            ทางลัด
          </span>
          <div role="group" aria-labelledby="hist-shortcuts" className="flex min-w-0 flex-wrap gap-1">
            <button
              type="button"
              className={buttonGhostClass}
              disabled={pending}
              onClick={() => {
                setMode("month");
                setMonth(lastMonth);
                go({ mode: "month", month: lastMonth });
              }}
            >
              เดือนล่าสุด ({fmtThaiMonth(lastMonth)})
            </button>
            <button
              type="button"
              className={buttonGhostClass}
              disabled={pending || !canPrevMonth}
              onClick={() => {
                setMode("month");
                setMonth(prevMonthValue);
                go({ mode: "month", month: prevMonthValue });
              }}
            >
              เดือนก่อนหน้า{canPrevMonth ? ` (${fmtThaiMonth(prevMonthValue)})` : ""}
            </button>
            <button
              type="button"
              className={buttonGhostClass}
              disabled={pending}
              onClick={() => {
                const f = fiscalYearOf(maxDate);
                setMode("fy");
                setFy(f);
                go({ mode: "fy", y: String(f) });
              }}
            >
              ปีงบประมาณล่าสุด ({fiscalYearOf(maxDate)})
            </button>
          </div>
        </div>
        <p className={`text-xs text-slate-500 ${FILTER_INDENT}`}>
          ข้อมูลที่มี: {fmtThaiDate(minDate)} - {fmtThaiDate(maxDate)} · ทางลัดนับจากวันล่าสุดที่มีข้อมูล
        </p>

        {choice ? (
          <div className="border-t border-brand-100 pt-3">
            <StepsFilterRows choice={choice} onChange={goFilter} />
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function range(a: number, b: number): number[] {
  return Array.from({ length: Math.max(b - a + 1, 0) }, (_, i) => a + i);
}

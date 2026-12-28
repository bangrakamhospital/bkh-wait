import { fiscalYearOf, monthsOf } from "@/lib/lab/period";
import type { LabPeriod, LabTab } from "@/lib/lab/types";
import { Card, buttonClass, inputClass } from "../ui";
import { fmtThaiMonth } from "../opd/history/historyFormat";
import { periodLabel } from "./labFormat";

const labelClass = "text-xs font-medium text-slate-600";

/**
 * Period filter of /lab (plain GET forms, the URL is the state): fiscal year
 * (1 Oct - 30 Sep) + month or the whole year, or a range of days.
 */
export function LabFilter({
  period,
  tab,
  minDate,
  maxDate,
  basePath = "/lab",
}: {
  period: LabPeriod;
  tab: LabTab;
  minDate: string;
  maxDate: string;
  basePath?: string;
}) {
  const fys: number[] = [];
  for (let y = fiscalYearOf(maxDate); y >= fiscalYearOf(minDate); y--) fys.push(y);
  const months = monthsOf(period.fyFrom, period.fyTo).reverse();
  const tabInput = tab !== "overview" ? <input type="hidden" name="tab" value={tab} /> : null;
  return (
    <Card>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <form method="get" action={basePath} className="flex flex-wrap items-end gap-2">
          {tabInput}
          <label className="flex flex-col gap-1">
            <span className={labelClass}>ปีงบประมาณ</span>
            <select name="fy" defaultValue={String(period.fyBE)} className={`${inputClass} w-28`}>
              {fys.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>เดือน</span>
            <select name="month" defaultValue={period.mode === "month" ? period.from.slice(0, 7) : ""} className={`${inputClass} w-40`}>
              <option value="">ทั้งปีงบประมาณ</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {fmtThaiMonth(m)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={buttonClass}>
            แสดง
          </button>
        </form>
        <form method="get" action={basePath} className="flex flex-wrap items-end gap-2">
          {tabInput}
          <label className="flex flex-col gap-1">
            <span className={labelClass}>ตั้งแต่วันที่</span>
            <input type="date" name="from" required min={minDate} max={maxDate} defaultValue={period.from} className={`${inputClass} w-36`} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>ถึงวันที่</span>
            <input type="date" name="to" required min={minDate} max={maxDate} defaultValue={period.to} className={`${inputClass} w-36`} />
          </label>
          <button type="submit" className={buttonClass}>
            แสดงช่วงวันที่
          </button>
        </form>
      </div>
      <p className="mt-3 text-xs text-slate-600">
        กำลังแสดง: <span className="font-medium">{periodLabel(period)}</span> · ค่าสะสมปีงบ {period.fyBE} นับตั้งแต่ 1 ต.ค. ถึงวันล่าสุดที่มีข้อมูล ·
        เปลี่ยนปีงบแล้วกด “แสดง” จะได้ทั้งปีงบนั้น
      </p>
    </Card>
  );
}

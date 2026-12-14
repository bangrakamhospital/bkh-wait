import type { HistoryStd } from "@/lib/opd/history-std-types";
import type { OpdHistory } from "@/lib/opd/history-types";
import { ErrorState } from "../../ui";
import { HistoryCards } from "./HistoryCards";
import { HistoryClinicTable } from "./HistoryClinicTable";
import { HistoryDefinitions } from "./HistoryDefinitions";
import { HistoryDetails } from "./HistoryDetails";
import { HistoryExportButton } from "./HistoryExportButton";
import { HistoryLabTat } from "./HistoryLabTat";
import { HistoryStdDefinitions, HistoryStdView } from "./HistoryStd";
import { HistoryTrendChart } from "./HistoryTrendChart";
import { HistoryWhenSection } from "./HistoryWhenSection";
import { fmtPeriodRange, stepsFilterLabel } from "./historyFormat";

/** The period parameters plus the steps filter (not the default), for links that change ?clinic=. */
function stepsQuery(baseQuery: string, data: OpdHistory): string {
  const q = new URLSearchParams(baseQuery);
  if (data.stepsFilter.shift !== "all") q.set("shift", data.stepsFilter.shift);
  if (data.stepsFilter.group !== "all") q.set("group", data.stepsFilter.group);
  return q.toString();
}

/**
 * Everything below the filter card for a successful result. baseQuery = the period parameters of the URL
 * (the clinic links add the steps filter).
 */
export function HistoryView({
  data,
  std,
  baseQuery,
}: {
  data: OpdHistory;
  /** The standard query (db/022): null = no computed day yet, undefined = could not be loaded. */
  std: HistoryStd | null | undefined;
  baseQuery: string;
}) {
  const clinic = data.trendClinicCode ? data.clinics.find((c) => c.clinicCode === data.trendClinicCode) : undefined;
  const scopeLabel = data.trendClinicCode ? `แผนก ${clinic?.clinicName ?? data.trendClinicCode}` : "ทุกแผนก";
  const filtered = !data.stepsFilter.isDefault;
  const notes = [
    data.period.clamped ? `ช่วงที่เลือกเกินวันที่มีข้อมูล จึงแสดงเฉพาะ ${fmtPeriodRange(data.period.from, data.period.to)}` : null,
  ].filter((n): n is string => n !== null);

  return (
    <>
      <section className="space-y-2 rounded-lg border border-brand-100 bg-surface p-4 shadow-sm" aria-label="ช่วงเวลาที่แสดง">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {data.period.label}
              {filtered ? <span className="text-brand-700"> · {stepsFilterLabel(data.stepsFilter)}</span> : null}
            </h2>
            <p className="text-xs text-slate-500">{fmtPeriodRange(data.period.from, data.period.to)}</p>
          </div>
          <HistoryExportButton data={data} std={std ?? null} />
        </div>
        <p className="text-xs text-slate-500">
          ตัวกรองช่วงที่มาลงทะเบียนและกลุ่มผู้ป่วยใช้กับตารางตาม query มาตรฐานและเวลาแลป
        </p>
        {notes.length > 0 ? (
          <ul role="note" className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        ) : null}
        {data.trendClinicCode ? (
          <p className="text-xs text-slate-700">กราฟในรายละเอียดเพิ่มเติมแสดงเฉพาะ {scopeLabel} (ตารางแผนกยังแสดงทุกแผนก)</p>
        ) : null}
      </section>

      {std === undefined ? (
        <ErrorState message="ไม่สามารถโหลดข้อมูลตาม query มาตรฐานได้ กรุณาลองใหม่อีกครั้ง" />
      ) : (
        <HistoryStdView std={std} filterLabel={stepsFilterLabel(data.stepsFilter)} />
      )}

      <HistoryStdDefinitions />

      <HistoryLabTat data={data.labTat} daysWithData={data.daysWithData} filter={data.stepsFilter} periodLabel={data.period.label} />

      <HistoryDetails initiallyOpen={data.trendClinicCode !== null}>
        <HistoryCards data={data} />

        <HistoryClinicTable
          clinics={data.clinics}
          totals={data.totals}
          baseQuery={stepsQuery(baseQuery, data)}
          selectedCode={data.trendClinicCode}
        />

        <HistoryTrendChart points={data.trend} granularity={data.granularity} scopeLabel={scopeLabel} />

        <HistoryWhenSection weekdays={data.weekdays} hours={data.hours} scopeLabel={scopeLabel} />

        <HistoryDefinitions />
      </HistoryDetails>
    </>
  );
}

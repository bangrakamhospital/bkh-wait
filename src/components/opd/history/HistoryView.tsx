import type { OpdHistory } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { HistoryCards } from "./HistoryCards";
import { HistoryClinicTable } from "./HistoryClinicTable";
import { HistoryDefinitions } from "./HistoryDefinitions";
import { HistoryDetails } from "./HistoryDetails";
import { HistoryExportButton } from "./HistoryExportButton";
import { HistoryLabTat } from "./HistoryLabTat";
import { HistoryOriginsSection } from "./HistoryOriginsSection";
import { HistoryRoomOriginsProvider } from "./HistoryRoomOrigins";
import { HistoryStepsByClinic } from "./HistoryStepsByClinic";
import { HistoryStepsDefinitions } from "./HistoryStepsDefinitions";
import { HistoryStepsFilterBar } from "./HistoryStepsFilterBar";
import { HistoryStepsOverview } from "./HistoryStepsOverview";
import { HistoryTrendChart } from "./HistoryTrendChart";
import { HistoryWhenSection } from "./HistoryWhenSection";
import { fmtPeriodRange } from "./historyFormat";

/** The period parameters plus the steps filter (not the default), for links that change ?clinic=. */
function stepsQuery(baseQuery: string, data: OpdHistory): string {
  const q = new URLSearchParams(baseQuery);
  if (data.stepsFilter.shift !== "all") q.set("shift", data.stepsFilter.shift);
  if (data.stepsFilter.group !== "all") q.set("group", data.stepsFilter.group);
  return q.toString();
}

/**
 * Everything below the period picker for a successful result. baseQuery = the period parameters of the URL;
 * linkQuery = with ?clinic= (links that change only the steps filter keep both).
 */
export function HistoryView({ data, baseQuery, linkQuery }: { data: OpdHistory; baseQuery: string; linkQuery: string }) {
  const clinic = data.trendClinicCode ? data.clinics.find((c) => c.clinicCode === data.trendClinicCode) : undefined;
  const scopeLabel = data.trendClinicCode ? `แผนก ${clinic?.clinicName ?? data.trendClinicCode}` : "ทุกแผนก";

  return (
    <>
      <section className="space-y-1 rounded-lg border border-brand-100 bg-surface p-4 shadow-sm" aria-label="ช่วงเวลาที่แสดง">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">
            {data.period.label}
            <span className="ml-2 text-xs font-normal text-slate-500">{fmtPeriodRange(data.period.from, data.period.to)}</span>
          </h2>
          <HistoryExportButton data={data} />
        </div>
        <p className="text-sm text-slate-700">
          มีข้อมูล {fmtNum(data.daysWithData)} วัน จากทั้งหมด {fmtNum(data.daysInPeriod)} วันในช่วงนี้
        </p>
        <p className="text-xs text-slate-500">
          จำนวนวันที่มีข้อมูลน้อยกว่าวันตามปฏิทินได้ เพราะวันที่คลินิกปิด เช่น เสาร์ อาทิตย์ และวันหยุดนักขัตฤกษ์ ไม่มีข้อมูล หรือบางวันยังไม่ได้นำเข้าข้อมูล
        </p>
        {data.period.clamped ? (
          <p role="note" className="text-xs text-amber-900">
            ช่วงที่เลือกเกินวันที่มีข้อมูล จึงแสดงเฉพาะ {fmtPeriodRange(data.period.from, data.period.to)}
          </p>
        ) : null}
        {data.daysWithoutSegments > 0 ? (
          <p role="note" className="text-xs text-amber-900">
            มี {fmtNum(data.daysWithoutSegments)} วันที่นับจำนวนผู้ป่วยได้ แต่ไม่มีเวลารอรายขั้นตอน จึงนับในจำนวนผู้ป่วยแต่ไม่นับในเวลารอ
          </p>
        ) : null}
        {data.trendClinicCode ? (
          <p className="text-xs text-slate-700">กราฟด้านล่างแสดงเฉพาะ {scopeLabel} (ตารางแผนกยังแสดงทุกแผนก)</p>
        ) : null}
      </section>

      <HistoryStepsFilterBar
        key={`${data.stepsFilter.shift}|${data.stepsFilter.group}`}
        filter={data.stepsFilter}
        linkQuery={linkQuery}
      />

      <HistoryStepsOverview data={data} />

      <HistoryRoomOriginsProvider key={`steps:${baseQuery}`} baseQuery={baseQuery}>
        <HistoryStepsByClinic data={data} />
      </HistoryRoomOriginsProvider>

      <HistoryLabTat data={data.labTat} daysWithData={data.daysWithData} />

      <HistoryOriginsSection key={`origins:${baseQuery}`} baseQuery={baseQuery} />

      <HistoryStepsDefinitions />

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

import { NO_LAB_TOTAL_LABEL, SERVICE_STEPS, SERVICE_TOTAL_LABEL, type OpdHistory } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { Card } from "../../ui";
import { LowShareBadge } from "./HistoryStepsCount";
import {
  LOW_SHARE_NOTE,
  NO_LAB_MEANING,
  SUPPRESSED_NOTE,
  SUPPRESSED_TEXT,
  hoursMinutesText,
  noLabCountText,
  noLabDaysNote,
  noLabState,
  stepsCoverage,
  stepsFilterDaysNote,
  stepsFilterLabel,
  stepsShare,
  stepsState,
} from "./historyFormat";

/**
 * The hospital's paper form for all clinics: five steps and the total, average minutes, then the total without lab.
 * Follows data.stepsFilter, like "แยกตามแผนก" (its total = the clinics).
 */
export function HistoryStepsOverview({ data }: { data: OpdHistory }) {
  const s = data.totals.serviceSteps;
  const coverage = stepsCoverage(data);
  const filterNote = stepsFilterDaysNote(data);
  const state = stepsState(s, coverage.daysWithoutSteps);
  const share = stepsShare(s);
  const steps = s.steps;
  const total = s.totalMinutes;
  const long = total !== null ? hoursMinutesText(total) : null;
  const nl = data.totals.serviceStepsNoLab;
  const nlState = noLabState(nl);
  const nlCount = noLabCountText(nl);
  const nlLong = nl.totalMinutes !== null ? hoursMinutesText(nl.totalMinutes) : null;
  const noLabDays = noLabDaysNote(data.daysWithData, coverage.daysWithoutNoLab);

  return (
    <Card title="ภาพรวมทุกแผนก">
      <p className="mb-3 text-sm text-slate-600">
        {data.period.label} · <span className="font-medium text-slate-800">ตัวกรอง {stepsFilterLabel(data.stepsFilter)}</span>
      </p>
      {state === "ok" && steps !== null && total !== null ? (
        <>
          <table className="w-full max-w-xl border-collapse text-base">
            <caption className="sr-only">ระยะเวลาเฉลี่ยของแต่ละขั้นตอนการบริการ ทุกแผนก (นาที)</caption>
            <thead>
              <tr className="border-b-2 border-brand-200 text-left text-slate-700">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  ขั้นตอนการบริการ
                </th>
                <th scope="col" className="py-2 text-right font-semibold">
                  เวลาเฉลี่ย (นาที)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {SERVICE_STEPS.map((step, i) => (
                <tr key={step.key}>
                  <th scope="row" className="py-3 pr-3 text-left font-normal">
                    {i + 1}. {step.label}
                  </th>
                  <td className="py-3 text-right text-xl font-semibold tabular-nums">
                    {fmtNum(steps[step.key])} <span className="text-sm font-normal text-slate-600">นาที</span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-brand-200 bg-brand-50">
                <th scope="row" className="px-2 py-3 text-left font-bold">
                  {SERVICE_TOTAL_LABEL}
                </th>
                <td className="px-2 py-3 text-right text-2xl font-bold tabular-nums text-brand-700">
                  {fmtNum(total)} <span className="text-sm font-normal text-slate-700">นาที</span>
                  {long ? <span className="block text-sm font-normal text-slate-700">({long})</span> : null}
                </td>
              </tr>
              <tr className="border-t border-brand-200 bg-brand-50">
                <th scope="row" className="px-2 py-3 text-left font-bold">
                  {NO_LAB_TOTAL_LABEL}
                  <span className="block text-xs font-normal text-slate-700">{NO_LAB_MEANING}</span>
                </th>
                <td className="px-2 py-3 text-right tabular-nums">
                  {nlState === "ok" && nl.totalMinutes !== null ? (
                    <>
                      <span className="text-xl font-bold text-brand-700">{fmtNum(nl.totalMinutes)}</span>{" "}
                      <span className="text-sm font-normal text-slate-700">นาที</span>
                      {nlLong ? <span className="block text-sm font-normal text-slate-700">({nlLong})</span> : null}
                    </>
                  ) : (
                    <span className="text-sm text-slate-700">
                      {nlState === "suppressed" ? SUPPRESSED_TEXT : nlState === "notCalculated" ? "ยังไม่ได้คำนวณ" : "-"}
                    </span>
                  )}
                  {nlCount ? <span className="block text-xs font-normal text-slate-700">{nlCount}</span> : null}
                </td>
              </tr>
            </tfoot>
          </table>
          <p className="mt-3 text-sm text-slate-700">
            คำนวณจากผู้ป่วยที่มีเวลาครบทุกขั้นตอน {fmtNum(s.n ?? 0)} จาก {fmtNum(s.base)} ราย
            {!share.suppressed && share.percentText ? ` (${share.percentText} ของผู้ป่วยที่พบแพทย์)` : null}
            {!share.suppressed && share.low ? <LowShareBadge /> : null}
          </p>
          <p className="mt-1 text-xs text-slate-600">นับเป็นครั้งที่มารับบริการ มาหลายครั้งนับหลายครั้ง</p>
          {!share.suppressed && share.low ? <p className="mt-1 text-xs text-slate-700">{LOW_SHARE_NOTE}</p> : null}
          {noLabDays ? (
            <p role="note" className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {noLabDays}
            </p>
          ) : null}
        </>
      ) : state === "suppressed" ? (
        <div className="space-y-1">
          <p className="text-lg font-semibold text-slate-700">{SUPPRESSED_TEXT}</p>
          <p className="text-sm text-slate-600">{SUPPRESSED_NOTE}</p>
        </div>
      ) : state === "notCalculated" ? (
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {data.stepsFilter.isDefault
            ? `ช่วงนี้ยังไม่ได้คำนวณเวลาตามขั้นตอนการบริการ (${fmtNum(data.daysWithoutSteps)} วันที่มีข้อมูลแต่ยังไม่มีเวลารายขั้นตอน)`
            : (filterNote ?? "ตัวกรองนี้ยังไม่มีผู้ป่วยในช่วงนี้")}
        </p>
      ) : (
        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          {data.stepsFilter.isDefault ? "ในช่วงนี้" : "ในตัวกรองนี้"}ยังไม่มีผู้ป่วยรายใดที่มีเวลาครบทุกขั้นตอน (จากผู้ป่วย {fmtNum(s.base)} ราย)
        </p>
      )}
      {state !== "notCalculated" && (filterNote || (data.stepsFilter.isDefault && data.daysWithoutSteps > 0)) ? (
        <p role="note" className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {filterNote ?? `มี ${fmtNum(data.daysWithoutSteps)} วันที่ยังไม่ได้คำนวณเวลาตามขั้นตอน จึงไม่นับในตารางสรุป 6 บรรทัดนี้`}
        </p>
      ) : null}
    </Card>
  );
}

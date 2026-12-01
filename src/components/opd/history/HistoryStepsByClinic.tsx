import type { ReactNode } from "react";
import { SERVICE_STEPS, SERVICE_TOTAL_LABEL, type HistoryClinic } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { Card } from "../../ui";
import { StepsCount } from "./HistoryStepsCount";
import {
  COUNT_EXPLAIN,
  LOW_SHARE_NOTE,
  SHORT_STEP_LABELS,
  SHORT_TOTAL_LABEL,
  SUPPRESSED_NOTE,
  SUPPRESSED_TEXT,
  hoursMinutesText,
  stepsShare,
  stepsState,
} from "./historyFormat";

/** Column heading: label on the first line (whole words), unit on a smaller second line. */
function Head({ children, unit, className }: { children: ReactNode; unit: string; className?: string }) {
  return (
    <th scope="col" className={`px-1.5 py-2 align-bottom font-semibold ${className ?? "text-right"}`}>
      <span className="block">{children}</span>
      <span className="block text-xs font-normal text-slate-600">{unit}</span>
    </th>
  );
}

const word = "inline-block";

/** Same six lines per clinic. Server order kept; clinics without complete times go to one line below. */
export function HistoryStepsByClinic({ clinics, daysWithoutSteps }: { clinics: HistoryClinic[]; daysWithoutSteps: number }) {
  const rows = clinics.map((c) => ({ c, state: stepsState(c.serviceSteps, daysWithoutSteps) }));
  const shown = rows.filter((r) => r.state === "ok" || r.state === "suppressed");
  const empty = rows.filter((r) => r.state !== "ok" && r.state !== "suppressed");
  const anySuppressed = shown.some((r) => r.state === "suppressed");
  const anyLow = shown.some((r) => {
    const sh = stepsShare(r.c.serviceSteps);
    return !sh.suppressed && sh.low;
  });

  const numCell = "px-1.5 py-2 text-right text-base tabular-nums";

  return (
    <Card title="แยกตามแผนก">
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700">ยังไม่มีแผนกที่มีเวลาครบทุกขั้นตอนในช่วงนี้</p>
      ) : (
        <>
          <p className="mb-2 text-sm text-slate-700">{COUNT_EXPLAIN}</p>
          {/* Wide screens: table. display:none removes the other layout from assistive technology. */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full table-fixed border-collapse text-sm">
              <caption className="sr-only">ระยะเวลาเฉลี่ยของแต่ละขั้นตอนการบริการ แยกตามแผนก (นาที)</caption>
              <colgroup>
                <col className="w-[15%]" />
                {SERVICE_STEPS.map((step) => (
                  <col key={step.key} className="w-[11%]" />
                ))}
                <col className="w-[10%]" />
                <col className="w-[20%]" />
              </colgroup>
              <thead>
                <tr className="border-b-2 border-brand-200 text-slate-700">
                  <th scope="col" className="px-1.5 py-2 text-left align-bottom font-semibold">
                    แผนก
                  </th>
                  {SERVICE_STEPS.map((step, i) => (
                    <Head key={step.key} unit="(นาที)">
                      {i + 1}. <span className={word}>{SHORT_STEP_LABELS[i]}</span>
                    </Head>
                  ))}
                  <Head unit="(นาที)">
                    <span className={`${word} font-bold`}>{SHORT_TOTAL_LABEL}</span>
                  </Head>
                  <Head unit="(ราย)">
                    <span className={word}>ผู้ป่วยที่ใช้</span><span className={word}>คิดเวลาเฉลี่ย</span>
                  </Head>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {shown.map(({ c, state }) => {
                  const st = c.serviceSteps;
                  const long = st.totalMinutes !== null ? hoursMinutesText(st.totalMinutes) : null;
                  return (
                    <tr key={c.clinicCode}>
                      <th scope="row" className="px-1.5 py-2 text-left font-medium">
                        {c.clinicName}
                      </th>
                      {state === "ok" && st.steps !== null && st.totalMinutes !== null ? (
                        <>
                          {SERVICE_STEPS.map((step) => (
                            <td key={step.key} className={numCell}>
                              {fmtNum(st.steps![step.key])}
                            </td>
                          ))}
                          <td className={`${numCell} bg-brand-50 font-bold text-brand-700`}>
                            {fmtNum(st.totalMinutes)}
                            {long ? <span className="block text-xs font-normal text-slate-700">{long}</span> : null}
                          </td>
                        </>
                      ) : (
                        <td colSpan={6} className="px-1.5 py-2 text-center text-slate-600">
                          {SUPPRESSED_TEXT}
                        </td>
                      )}
                      <td className="px-1.5 py-2 text-right">
                        <StepsCount share={stepsShare(st)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Phones and tablets: one small paper-form card per clinic. */}
          <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
            {shown.map(({ c, state }) => {
              const st = c.serviceSteps;
              const long = st.totalMinutes !== null ? hoursMinutesText(st.totalMinutes) : null;
              return (
                <li key={c.clinicCode} className="rounded-md border border-brand-100 p-3">
                  <h3 className="text-base font-semibold">{c.clinicName}</h3>
                  {state === "ok" && st.steps !== null && st.totalMinutes !== null ? (
                    <dl className="mt-1 divide-y divide-brand-100 text-sm">
                      {SERVICE_STEPS.map((step, i) => (
                        <div key={step.key} className="flex items-baseline justify-between gap-3 py-1">
                          <dt>
                            {i + 1}. {SHORT_STEP_LABELS[i]}
                          </dt>
                          <dd className="text-base tabular-nums">{fmtNum(st.steps![step.key])} นาที</dd>
                        </div>
                      ))}
                      <div className="flex items-baseline justify-between gap-3 bg-brand-50 px-1 py-1.5 font-bold">
                        <dt>{SERVICE_TOTAL_LABEL}</dt>
                        <dd className="text-right text-lg tabular-nums text-brand-700">
                          {fmtNum(st.totalMinutes)} นาที
                          {long ? <span className="block text-xs font-normal text-slate-700">{long}</span> : null}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-1 text-sm text-slate-600">{SUPPRESSED_TEXT}</p>
                  )}
                  <p className="mt-2 border-t border-brand-100 pt-2 text-sm text-slate-700">ผู้ป่วยที่ใช้คิดเวลาเฉลี่ย</p>
                  <StepsCount share={stepsShare(st)} unit />
                </li>
              );
            })}
          </ul>
        </>
      )}
      {anySuppressed ? <p className="mt-2 text-xs text-slate-500">{SUPPRESSED_NOTE}</p> : null}
      {anyLow ? <p className="mt-2 text-xs text-slate-700">{LOW_SHARE_NOTE}</p> : null}
      {empty.length > 0 ? (
        <p className="mt-3 text-sm text-slate-700">
          แผนกที่ยังไม่มีข้อมูลครบทุกขั้นตอน: {empty.map((r) => r.c.clinicName).join(", ")}
        </p>
      ) : null}
    </Card>
  );
}

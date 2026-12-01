import { SERVICE_STEPS, SERVICE_TOTAL_LABEL, type HistoryClinic } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { Card } from "../../ui";
import {
  SHORT_STEP_LABELS,
  SHORT_TOTAL_LABEL,
  SUPPRESSED_NOTE,
  SUPPRESSED_TEXT,
  stepsNOfBase,
  stepsState,
} from "./historyFormat";

/** Same six lines per clinic. Server order kept; clinics without complete times go to one line below. */
export function HistoryStepsByClinic({ clinics, daysWithoutSteps }: { clinics: HistoryClinic[]; daysWithoutSteps: number }) {
  const rows = clinics.map((c) => ({ c, state: stepsState(c.serviceSteps, daysWithoutSteps) }));
  const shown = rows.filter((r) => r.state === "ok" || r.state === "suppressed");
  const empty = rows.filter((r) => r.state !== "ok" && r.state !== "suppressed");
  const anySuppressed = shown.some((r) => r.state === "suppressed");

  const numCell = "px-2 py-2 text-right text-base tabular-nums";

  return (
    <Card title="แยกตามแผนก">
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700">ยังไม่มีแผนกที่มีเวลาครบทุกขั้นตอนในช่วงนี้</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-slate-600">เวลาเฉลี่ยเป็นนาที · จำนวนที่ใช้คำนวณ = ผู้ป่วยที่มีเวลาครบทุกขั้นตอน / ผู้ป่วยที่พบแพทย์</p>
          {/* Wide screens: table. display:none removes the other layout from assistive technology. */}
          <div className="hidden md:block">
            <table className="w-full table-fixed border-collapse text-sm">
              <caption className="sr-only">ระยะเวลาเฉลี่ยของแต่ละขั้นตอนการบริการ แยกตามแผนก (นาที)</caption>
              <thead>
                <tr className="border-b-2 border-brand-200 text-slate-700">
                  <th scope="col" className="w-[22%] px-2 py-2 text-left font-semibold">
                    แผนก
                  </th>
                  {SERVICE_STEPS.map((step, i) => (
                    <th key={step.key} scope="col" className="px-2 py-2 text-right font-semibold" title={step.label}>
                      {i + 1} {SHORT_STEP_LABELS[i]}
                    </th>
                  ))}
                  <th scope="col" className="px-2 py-2 text-right font-bold" title={SERVICE_TOTAL_LABEL}>
                    {SHORT_TOTAL_LABEL}
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-semibold">
                    จำนวนที่ใช้คำนวณ
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {shown.map(({ c, state }) => {
                  const st = c.serviceSteps;
                  return (
                    <tr key={c.clinicCode}>
                      <th scope="row" className="px-2 py-2 text-left font-medium">
                        {c.clinicName}
                      </th>
                      {state === "ok" && st.steps !== null && st.totalMinutes !== null ? (
                        <>
                          {SERVICE_STEPS.map((step) => (
                            <td key={step.key} className={numCell}>
                              {fmtNum(st.steps![step.key])}
                            </td>
                          ))}
                          <td className={`${numCell} bg-brand-50 font-bold text-brand-700`}>{fmtNum(st.totalMinutes)}</td>
                        </>
                      ) : (
                        <td colSpan={6} className="px-2 py-2 text-center text-slate-600">
                          {SUPPRESSED_TEXT}
                        </td>
                      )}
                      <td className="px-2 py-2 text-right text-xs tabular-nums text-slate-600">{stepsNOfBase(st)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Small screens: one small paper-form card per clinic. */}
          <ul className="space-y-3 md:hidden">
            {shown.map(({ c, state }) => {
              const st = c.serviceSteps;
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
                        <dd className="text-lg tabular-nums text-brand-700">{fmtNum(st.totalMinutes)} นาที</dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-1 text-sm text-slate-600">{SUPPRESSED_TEXT}</p>
                  )}
                  <p className="mt-1 text-xs text-slate-600">จำนวนที่ใช้คำนวณ {stepsNOfBase(st)} ราย</p>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {anySuppressed ? <p className="mt-2 text-xs text-slate-500">{SUPPRESSED_NOTE}</p> : null}
      {empty.length > 0 ? (
        <p className="mt-3 text-sm text-slate-700">
          แผนกที่ยังไม่มีข้อมูลครบทุกขั้นตอน: {empty.map((r) => r.c.clinicName).join(", ")}
        </p>
      ) : null}
    </Card>
  );
}

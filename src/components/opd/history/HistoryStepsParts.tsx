import type { ReactNode } from "react";
import { SERVICE_STEPS, SERVICE_TOTAL_LABEL, type HistorySteps } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { StepsCount } from "./HistoryStepsCount";
import { SHORT_STEP_LABELS, SHORT_TOTAL_LABEL, hoursMinutesText, stepsShare } from "./historyFormat";

/**
 * Row and card pieces of the six-line summary, shared by the public per-clinic
 * table (HistoryStepsByClinic) and the staff-only per-origin table, so that both
 * keep the same columns, units and count display.
 */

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
const numCell = "px-1.5 py-2 text-right text-base tabular-nums";

/** Colgroup of the table; `firstWidth` is a literal Tailwind width class for the name column. */
export function StepsColGroup({ firstWidth = "w-[15%]" }: { firstWidth?: string }) {
  return (
    <colgroup>
      <col className={firstWidth} />
      {SERVICE_STEPS.map((step) => (
        <col key={step.key} className="w-[11%]" />
      ))}
      <col className="w-[10%]" />
      <col className="w-[20%]" />
    </colgroup>
  );
}

export function StepsTableHead({ firstLabel }: { firstLabel: string }) {
  return (
    <thead>
      <tr className="border-b-2 border-brand-200 text-slate-700">
        <th scope="col" className="px-1.5 py-2 text-left align-bottom font-semibold">
          {firstLabel}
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
          <span className={word}>ผู้ป่วยที่ใช้</span>
          <span className={word}>คิดเวลาเฉลี่ย</span>
        </Head>
      </tr>
    </thead>
  );
}

/** The 5 step cells, the total and the count cell. `ok` false shows `emptyText` over the six value cells. */
export function StepsRowCells({
  st,
  ok,
  emptyText,
  countExtra,
}: {
  st: HistorySteps;
  ok: boolean;
  emptyText: string;
  countExtra?: ReactNode;
}) {
  const steps = ok ? st.steps : null;
  const total = ok ? st.totalMinutes : null;
  const long = total !== null ? hoursMinutesText(total) : null;
  return (
    <>
      {steps !== null && total !== null ? (
        <>
          {SERVICE_STEPS.map((step) => (
            <td key={step.key} className={numCell}>
              {fmtNum(steps[step.key])}
            </td>
          ))}
          <td className={`${numCell} bg-brand-50 font-bold text-brand-700`}>
            {fmtNum(total)}
            {long ? <span className="block text-xs font-normal text-slate-700">{long}</span> : null}
          </td>
        </>
      ) : (
        <td colSpan={6} className="px-1.5 py-2 text-center text-slate-600">
          {emptyText}
        </td>
      )}
      <td className="px-1.5 py-2 text-right">
        <StepsCount share={stepsShare(st)} />
        {countExtra}
      </td>
    </>
  );
}

/** Card body (below the card title): the step list or `emptyText`, then the count. */
export function StepsCardBody({
  st,
  ok,
  emptyText,
  countExtra,
}: {
  st: HistorySteps;
  ok: boolean;
  emptyText: string;
  countExtra?: ReactNode;
}) {
  const steps = ok ? st.steps : null;
  const total = ok ? st.totalMinutes : null;
  const long = total !== null ? hoursMinutesText(total) : null;
  return (
    <>
      {steps !== null && total !== null ? (
        <dl className="mt-1 divide-y divide-brand-100 text-sm">
          {SERVICE_STEPS.map((step, i) => (
            <div key={step.key} className="flex items-baseline justify-between gap-3 py-1">
              <dt>
                {i + 1}. {SHORT_STEP_LABELS[i]}
              </dt>
              <dd className="text-base tabular-nums">{fmtNum(steps[step.key])} นาที</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-3 bg-brand-50 px-1 py-1.5 font-bold">
            <dt>{SERVICE_TOTAL_LABEL}</dt>
            <dd className="text-right text-lg tabular-nums text-brand-700">
              {fmtNum(total)} นาที
              {long ? <span className="block text-xs font-normal text-slate-700">{long}</span> : null}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="mt-1 text-sm text-slate-600">{emptyText}</p>
      )}
      <p className="mt-2 border-t border-brand-100 pt-2 text-sm text-slate-700">ผู้ป่วยที่ใช้คิดเวลาเฉลี่ย</p>
      <StepsCount share={stepsShare(st)} unit />
      {countExtra}
    </>
  );
}

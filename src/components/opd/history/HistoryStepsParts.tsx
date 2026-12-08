import type { ReactNode } from "react";
import {
  NO_LAB_TOTAL_LABEL,
  SERVICE_STEPS,
  SERVICE_TOTAL_LABEL,
  type HistoryNoLab,
  type HistorySteps,
} from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { StepsCount } from "./HistoryStepsCount";
import {
  SHORT_STEP_LABELS,
  SHORT_TOTAL_LABEL,
  SUPPRESSED_TEXT,
  hoursMinutesText,
  noLabCountText,
  noLabState,
  stepsShare,
} from "./historyFormat";

/**
 * Row and card pieces of the six-line summary, shared by the public per-clinic
 * table (HistoryStepsByClinic) and the staff-only per-origin table, so that both
 * keep the same columns, units and count display. The column "รวม (ไม่มีแลป)"
 * is shown only where `noLab` is given (the per-clinic table: origins have none).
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
export function StepsColGroup({ firstWidth = "w-[15%]", withNoLab = false }: { firstWidth?: string; withNoLab?: boolean }) {
  return (
    <colgroup>
      <col className={firstWidth} />
      {SERVICE_STEPS.map((step) => (
        <col key={step.key} className={withNoLab ? "w-[10%]" : "w-[11%]"} />
      ))}
      <col className={withNoLab ? "w-[9%]" : "w-[10%]"} />
      {withNoLab ? <col className="w-[12%]" /> : null}
      <col className={withNoLab ? "w-[14%]" : "w-[20%]"} />
    </colgroup>
  );
}

export function StepsTableHead({ firstLabel, withNoLab = false }: { firstLabel: string; withNoLab?: boolean }) {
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
        {withNoLab ? (
          <Head unit="(นาที)">
            <span className={`${word} font-bold`}>{SHORT_TOTAL_LABEL}</span>{" "}
            <span className={`${word} font-bold`}>(ไม่มีแลป)</span>
          </Head>
        ) : null}
        <Head unit="(ราย)">
          <span className={word}>ผู้ป่วยที่ใช้</span>
          <span className={word}>คิดเวลาเฉลี่ย</span>
        </Head>
      </tr>
    </thead>
  );
}

/** Value lines of "รวม (ไม่มีแลป)": minutes, hours, "x จาก y ราย"; or why there is none. */
function NoLabValue({ nl, unit = false }: { nl: HistoryNoLab; unit?: boolean }) {
  const state = noLabState(nl);
  const count = noLabCountText(nl);
  if (state === "suppressed") return <span className="text-slate-600">{SUPPRESSED_TEXT}</span>;
  if (state === "notCalculated") return <span className="text-xs text-slate-600">ยังไม่ได้คำนวณ</span>;
  const total = nl.totalMinutes;
  const long = total !== null ? hoursMinutesText(total) : null;
  return (
    <>
      <span className="font-bold text-brand-700">
        {total === null ? "-" : fmtNum(total)}
        {unit && total !== null ? " นาที" : null}
      </span>
      {long ? <span className="block text-xs font-normal text-slate-700">{long}</span> : null}
      {count ? <span className="block text-xs font-normal text-slate-700">{count}</span> : null}
    </>
  );
}

/**
 * The 5 step cells, the total, "รวม (ไม่มีแลป)" when `noLab` is given, and the
 * count cell. `ok` false shows `emptyText` over the value cells (the no-lab
 * total is never shown without the steps: it is hidden whenever they are).
 */
export function StepsRowCells({
  st,
  ok,
  emptyText,
  countExtra,
  noLab,
}: {
  st: HistorySteps;
  ok: boolean;
  emptyText: string;
  countExtra?: ReactNode;
  noLab?: HistoryNoLab;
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
          {noLab ? (
            <td className={`${numCell} bg-brand-50`}>
              <NoLabValue nl={noLab} />
            </td>
          ) : null}
        </>
      ) : (
        <td colSpan={noLab ? 7 : 6} className="px-1.5 py-2 text-center text-slate-600">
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
  noLab,
}: {
  st: HistorySteps;
  ok: boolean;
  emptyText: string;
  countExtra?: ReactNode;
  noLab?: HistoryNoLab;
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
          {noLab ? (
            <div className="flex items-baseline justify-between gap-3 bg-brand-50 px-1 py-1.5">
              <dt className="font-bold">{NO_LAB_TOTAL_LABEL}</dt>
              <dd className="text-right text-base tabular-nums">
                <NoLabValue nl={noLab} unit />
              </dd>
            </div>
          ) : null}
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

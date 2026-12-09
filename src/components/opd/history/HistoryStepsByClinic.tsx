import type { OpdHistory } from "@/lib/opd/history-types";
import { Card } from "../../ui";
import { RoomButton } from "../StaffData";
import { StepsCardBody, StepsColGroup, StepsRowCells, StepsTableHead } from "./HistoryStepsParts";
import {
  COUNT_EXPLAIN,
  LOW_SHARE_NOTE,
  NO_LAB_MEANING,
  SUPPRESSED_NOTE,
  SUPPRESSED_TEXT,
  noLabDaysNote,
  stepsCoverage,
  stepsFilterDaysNote,
  stepsFilterLabel,
  stepsShare,
  stepsState,
} from "./historyFormat";

/**
 * Same six lines per clinic, of data.stepsFilter (HistoryStepsFilterBar). Server order kept; clinics without
 * complete times go to one line below.
 */
export function HistoryStepsByClinic({ data }: { data: OpdHistory }) {
  const { clinics, daysWithData } = data;
  const filtered = !data.stepsFilter.isDefault;
  const { daysWithoutSteps, daysWithoutNoLab } = stepsCoverage(data);
  const filterNote = stepsFilterDaysNote(data);
  const rows = clinics.map((c) => ({ c, state: stepsState(c.serviceSteps, daysWithoutSteps) }));
  const shown = rows.filter((r) => r.state === "ok" || r.state === "suppressed");
  const empty = rows.filter((r) => r.state !== "ok" && r.state !== "suppressed");
  const anySuppressed = shown.some((r) => r.state === "suppressed");
  const noLabDays = noLabDaysNote(daysWithData, daysWithoutNoLab);
  const anyLow = shown.some((r) => {
    const sh = stepsShare(r.c.serviceSteps);
    return !sh.suppressed && sh.low;
  });

  return (
    <Card title="แยกตามแผนก">
      <p className="mb-2 text-sm text-slate-700">
        {data.period.label} · <span className="font-medium text-slate-800">ตัวกรอง {stepsFilterLabel(data.stepsFilter)}</span>
      </p>
      {filterNote ? (
        <p role="note" className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {filterNote}
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-sm text-slate-700">ยังไม่มีแผนกที่มีเวลาครบทุกขั้นตอน{filtered ? "ในตัวกรองนี้" : "ในช่วงนี้"}</p>
      ) : (
        <>
          <p className="mb-2 text-sm text-slate-700">{COUNT_EXPLAIN}</p>
          <p className="mb-2 text-xs text-slate-700">
            “รวม (ไม่มีแลป)” = เวลารวมเฉลี่ยของผู้ป่วยกลุ่มเดียวกันที่ไม่มีการสั่งตรวจแลป ({NO_LAB_MEANING})
            บรรทัด “… จาก … ราย” ใต้ช่องนี้คือจำนวนผู้ป่วยที่ไม่มีแลป จากผู้ป่วยที่ใช้คิดเวลาเฉลี่ย
          </p>
          {/* Wide screens: table. display:none removes the other layout from assistive technology. */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full table-fixed border-collapse text-sm">
              <caption className="sr-only">
                ระยะเวลาเฉลี่ยของแต่ละขั้นตอนการบริการ แยกตามแผนก (นาที) ตัวกรอง {stepsFilterLabel(data.stepsFilter)}
              </caption>
              <StepsColGroup withNoLab />
              <StepsTableHead firstLabel="แผนก" withNoLab />
              <tbody className="divide-y divide-brand-100">
                {shown.map(({ c, state }) => (
                  <tr key={c.clinicCode}>
                    <th scope="row" className="px-1.5 py-2 text-left font-medium">
                      <RoomButton clinicCode={c.clinicCode} clinicName={c.clinicName} />
                    </th>
                    <StepsRowCells
                      st={c.serviceSteps}
                      ok={state === "ok"}
                      emptyText={SUPPRESSED_TEXT}
                      noLab={c.serviceStepsNoLab}
                    />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Phones and tablets: one small paper-form card per clinic. */}
          <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
            {shown.map(({ c, state }) => (
              <li key={c.clinicCode} className="rounded-md border border-brand-100 p-3">
                <h3 className="text-base font-semibold">
                  <RoomButton clinicCode={c.clinicCode} clinicName={c.clinicName} />
                </h3>
                <StepsCardBody
                  st={c.serviceSteps}
                  ok={state === "ok"}
                  emptyText={SUPPRESSED_TEXT}
                  noLab={c.serviceStepsNoLab}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {anySuppressed ? <p className="mt-2 text-xs text-slate-500">{SUPPRESSED_NOTE}</p> : null}
      {noLabDays && shown.length > 0 ? <p className="mt-2 text-xs text-amber-900">{noLabDays}</p> : null}
      {anyLow ? <p className="mt-2 text-xs text-slate-700">{LOW_SHARE_NOTE}</p> : null}
      {empty.length > 0 ? (
        <p className="mt-3 text-sm text-slate-700">
          {filtered ? "แผนกที่ไม่มีผู้ป่วยที่มีเวลาครบทุกขั้นตอนในตัวกรองนี้" : "แผนกที่ยังไม่มีข้อมูลครบทุกขั้นตอน"}:{" "}
          {empty.map((r) => r.c.clinicName).join(", ")}
        </p>
      ) : null}
    </Card>
  );
}

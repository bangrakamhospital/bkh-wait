import type { ReactNode } from "react";
import {
  PROVINCIAL_PERIODS,
  STEPS_GROUPS,
  type ProvincialPeriodKey,
  type StepsGroupKey,
} from "@/lib/opd/history-types";
import { Chip } from "../../ui";
import { STEPS_FILTER_NOTES } from "./historyFormat";

export type StepsChoice = { shift: ProvincialPeriodKey; group: StepsGroupKey };

/** "/opd/history?..." of a filter; ทั้งวัน / ทั้งหมด are left out of the URL (the default). */
export function stepsFilterHref(linkQuery: string, { shift, group }: StepsChoice): string {
  const q = new URLSearchParams(linkQuery);
  q.delete("shift");
  q.delete("group");
  if (shift !== "all") q.set("shift", shift);
  if (group !== "all") q.set("group", group);
  const s = q.toString();
  return s ? `/opd/history?${s}` : "/opd/history";
}

/** Rows of the filter card: the labels share one column from sm up; on phones the label sits above its controls. */
export const FILTER_ROW = "grid gap-x-3 gap-y-1 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-center";
export const FILTER_LABEL = "text-xs font-medium text-slate-700";
/** Content of a row without a label, aligned with the controls of the labelled rows. */
export const FILTER_INDENT = "sm:pl-[calc(9rem+0.75rem)]";

/** A labelled row of buttons. */
export function FilterRow({ id, label, children }: { id: string; label: ReactNode; children: ReactNode }) {
  return (
    <div className={FILTER_ROW}>
      <span id={id} className={FILTER_LABEL}>
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="flex min-w-0 flex-wrap gap-1">
        {children}
      </div>
    </div>
  );
}

/**
 * The filter of the service steps inside the period card: period of
 * registration x patient group. The URL is the state (?shift= / ?group=):
 * HistoryPeriodPicker navigates, this shows the choice.
 */
export function StepsFilterRows({ choice, onChange }: { choice: StepsChoice; onChange: (next: StepsChoice) => void }) {
  return (
    <div className="space-y-2">
      <FilterRow id="steps-filter-shift" label="ช่วงที่มาลงทะเบียน">
        {PROVINCIAL_PERIODS.map((p) => (
          <Chip key={p.key} active={choice.shift === p.key} onClick={() => onChange({ ...choice, shift: p.key })}>
            {p.label}
          </Chip>
        ))}
      </FilterRow>
      <FilterRow id="steps-filter-group" label="กลุ่มผู้ป่วย">
        {STEPS_GROUPS.map((g) => (
          <Chip key={g.key} active={choice.group === g.key} onClick={() => onChange({ ...choice, group: g.key })}>
            {g.label}
          </Chip>
        ))}
      </FilterRow>
      <details className={`text-xs ${FILTER_INDENT}`}>
        <summary className="w-fit cursor-pointer text-brand-700 hover:underline">ความหมายของตัวกรอง</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-600">
          <li>
            ใช้กับ “ภาพรวมทุกแผนก” “แยกตามแผนก” และชีตสรุป 6 ขั้นตอนใน Excel “เวลาแลป” ใช้เฉพาะช่วงที่มาลงทะเบียน
            ส่วนอื่นของหน้าไม่ขึ้นกับตัวกรองนี้
          </li>
          {STEPS_FILTER_NOTES.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

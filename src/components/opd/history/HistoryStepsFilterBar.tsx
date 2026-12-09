"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  PROVINCIAL_PERIODS,
  STEPS_GROUPS,
  type HistoryStepsFilter,
  type ProvincialPeriodKey,
  type StepsGroupKey,
} from "@/lib/opd/history-types";
import { Card, Chip } from "../../ui";
import { STEPS_FILTER_NOTES } from "./historyFormat";

type Choice = { shift: ProvincialPeriodKey; group: StepsGroupKey };

/** "/opd/history?..." of a filter; ทั้งวัน / ทั้งหมด are left out of the URL (the default). */
export function stepsFilterHref(linkQuery: string, { shift, group }: Choice): string {
  const q = new URLSearchParams(linkQuery);
  q.delete("shift");
  q.delete("group");
  if (shift !== "all") q.set("shift", shift);
  if (group !== "all") q.set("group", group);
  const s = q.toString();
  return s ? `/opd/history?${s}` : "/opd/history";
}

/**
 * Filter of the service steps ("ภาพรวมทุกแผนก", "แยกตามแผนก", Excel): period
 * of registration x patient group. The URL is the state (?shift= / ?group=),
 * so a link keeps it. linkQuery = the page's period and ?clinic=. Mount with
 * a key of the filter: the pressed button shows the choice until the page
 * of the new filter arrives.
 */
export function HistoryStepsFilterBar({ filter, linkQuery }: { filter: HistoryStepsFilter; linkQuery: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [choice, setChoice] = useState<Choice>({ shift: filter.shift, group: filter.group });

  const go = (next: Choice) => {
    if (next.shift === choice.shift && next.group === choice.group) return;
    setChoice(next);
    startTransition(() => router.push(stepsFilterHref(linkQuery, next), { scroll: false }));
  };

  return (
    <Card
      title="ตัวกรองเวลาตามขั้นตอนการบริการ"
      action={pending ? <Loader2 size={16} className="animate-spin text-slate-500" aria-label="กำลังโหลด" /> : null}
    >
      <p className="mb-3 text-xs text-slate-700">
        ใช้กับ “ภาพรวมทุกแผนก” “แยกตามแผนก” และชีตสรุป 6 ขั้นตอนใน Excel
      </p>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span id="steps-filter-shift" className="w-full text-xs font-medium text-slate-700 sm:w-24">
            ช่วงที่มาลงทะเบียน
          </span>
          <div role="group" aria-labelledby="steps-filter-shift" className="flex flex-wrap gap-1">
            {PROVINCIAL_PERIODS.map((p) => (
              <Chip key={p.key} active={choice.shift === p.key} onClick={() => go({ ...choice, shift: p.key })}>
                {p.label}
              </Chip>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span id="steps-filter-group" className="w-full text-xs font-medium text-slate-700 sm:w-24">
            กลุ่มผู้ป่วย
          </span>
          <div role="group" aria-labelledby="steps-filter-group" className="flex min-w-0 flex-wrap gap-1">
            {STEPS_GROUPS.map((g) => (
              <Chip key={g.key} active={choice.group === g.key} onClick={() => go({ ...choice, group: g.key })}>
                {g.label}
              </Chip>
            ))}
          </div>
        </div>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-600">
        {STEPS_FILTER_NOTES.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </Card>
  );
}

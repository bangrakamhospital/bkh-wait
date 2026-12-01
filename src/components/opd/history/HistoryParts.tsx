import { ArrowDown, ArrowUp, CircleSlash, Minus } from "lucide-react";
import type { HistoryChange, HistorySegment } from "@/lib/opd/history-types";
import { describeChange, statText } from "./historyFormat";

/** Change versus the previous period: icon + text (never colour alone). */
export function ChangeText({ change }: { change: HistoryChange | null }) {
  const { kind, text } = describeChange(change);
  const Icon = kind === "faster" ? ArrowDown : kind === "slower" ? ArrowUp : kind === "same" ? Minus : CircleSlash;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-slate-700">
      <Icon size={13} aria-hidden />
      {text}
    </span>
  );
}

/** One statistic of a segment: suppressed notice, "-" or the number. */
export function StatValue({
  segment,
  stat,
}: {
  segment: HistorySegment;
  stat: "avgMinutes" | "medianMinutes" | "p90Minutes";
}) {
  const text = statText(segment, stat);
  if (segment.suppressed) return <span className="text-xs text-slate-500">{text}</span>;
  if (text === "-") {
    return (
      <span title="ไม่มีข้อมูลเวลา" className="text-slate-500">
        -
      </span>
    );
  }
  return <>{text}</>;
}

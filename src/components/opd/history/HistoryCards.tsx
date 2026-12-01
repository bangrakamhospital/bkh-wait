import type { HistoryChange, HistorySegment, OpdHistory } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { ChangeText } from "./HistoryParts";
import { SUPPRESSED_TEXT, daysInclusive, nOfBaseText, roundMin, statText } from "./historyFormat";

function AvgCard({
  title,
  segment,
  change,
  previousLabel,
}: {
  title: string;
  segment: HistorySegment;
  change: HistoryChange | null;
  previousLabel: string | null;
}) {
  const avg = segment.suppressed ? null : segment.avgMinutes;
  return (
    <div className="rounded-lg border border-brand-100 bg-surface p-4 shadow-sm">
      <div className="text-sm text-slate-600">{title} (เฉลี่ย)</div>
      <div className="mt-1 text-2xl font-bold text-brand-700">
        {avg !== null ? (
          <>
            {roundMin(avg)}
            <span className="ml-1 text-xs font-normal text-slate-500">นาที</span>
          </>
        ) : segment.suppressed ? (
          <span className="text-base font-semibold text-slate-600">{SUPPRESSED_TEXT}</span>
        ) : (
          <span className="text-slate-500" title="ไม่มีข้อมูลเวลา">
            -
          </span>
        )}
      </div>
      {!segment.suppressed && avg === null ? <div className="text-xs text-slate-500">ไม่มีข้อมูลเวลา</div> : null}
      <div className="mt-1 text-xs text-slate-600">
        มัธยฐาน {statText(segment, "medianMinutes")} · P90 {statText(segment, "p90Minutes")}
        {segment.suppressed ? "" : " นาที"}
      </div>
      <div className="text-xs text-slate-500">วัดเวลาได้ {nOfBaseText(segment)} ราย</div>
      <div className="mt-1 text-xs">
        <ChangeText change={change} />
        {previousLabel ? <span className="text-slate-500"> เทียบกับ {previousLabel}</span> : null}
      </div>
    </div>
  );
}

export function HistoryCards({ data }: { data: OpdHistory }) {
  const t = data.totals;
  const prev = data.previous;
  const prevLabel = prev ? prev.label : null;

  // Share of days with data, compared per calendar day so periods of different length stay comparable.
  let unfair = false;
  if (prev && data.daysInPeriod > 0) {
    const prevDays = daysInclusive(prev.from, prev.to);
    const curShare = data.daysWithData / data.daysInPeriod;
    const prevShare = prevDays > 0 ? prev.daysWithData / prevDays : 0;
    unfair = Math.min(curShare, prevShare) < 0.8 * Math.max(curShare, prevShare);
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-brand-100 bg-surface p-4 shadow-sm">
          <div className="text-sm text-slate-600">ผู้ป่วยที่ได้พบแพทย์</div>
          <div className="mt-1 text-2xl font-bold text-brand-700">
            {fmtNum(t.seen)}
            <span className="ml-1 text-xs font-normal text-slate-500">ราย</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">รวมทุกแผนกที่แสดงในช่วงนี้</div>
        </div>
        <AvgCard
          title="ซักประวัติ → พบแพทย์"
          segment={t.screenToDoctor}
          change={t.screenToDoctorChange}
          previousLabel={prevLabel}
        />
        <AvgCard title="พบแพทย์ → รับยา" segment={t.doctorToRx} change={t.doctorToRxChange} previousLabel={prevLabel} />
      </div>
      <p className="text-xs text-slate-600">
        ค่าเฉลี่ยถูกดึงขึ้นได้จากผู้ป่วยส่วนน้อยที่รอนานมาก ส่วนมัธยฐานคือค่ากลาง (ครึ่งหนึ่งรอน้อยกว่านี้) · P90 คือผู้ป่วย 90%
        รอไม่นานกว่านี้
      </p>
      {prev === null ? (
        <p className="text-xs text-slate-600">ไม่มีช่วงเปรียบเทียบ: ช่วงก่อนหน้าอยู่นอกวันที่ที่มีข้อมูล</p>
      ) : null}
      {prev && prev.daysWithoutSegments > 0 ? (
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {prev.label} มี {fmtNum(prev.daysWithoutSegments)} วันที่ไม่มีเวลารอครบทุกแผนก ผลเปรียบเทียบจึงอาจคลาดเคลื่อน
        </p>
      ) : null}
      {unfair && prev ? (
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          สัดส่วนวันที่มีข้อมูลของสองช่วงต่างกันมาก (ช่วงนี้ {fmtNum(data.daysWithData)} วัน, {prev.label} {fmtNum(prev.daysWithData)} วัน) ผลเปรียบเทียบจึงอาจคลาดเคลื่อน
        </p>
      ) : null}
    </div>
  );
}

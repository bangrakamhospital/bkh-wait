import type { HistoryHour, HistorySegment, HistoryWeekday } from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { Card, EmptyState } from "../../ui";
import { HistoryHourChart } from "./HistoryHourChart";
import { SUPPRESSED_NOTE, SUPPRESSED_TEXT, WEEKDAY_NAMES, niceMax, roundMin, slowestOf, visibleAvg } from "./historyFormat";

function BarRow({ label, segment, max }: { label: string; segment: HistorySegment; max: number }) {
  const v = visibleAvg(segment);
  return (
    <div className="flex items-center gap-2">
      <span className="w-40 shrink-0 text-xs text-slate-600 sm:w-56">{label}</span>
      <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
        {v !== null ? <div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min((v / max) * 100, 100)}%` }} /> : null}
      </div>
      <span className="w-28 shrink-0 text-right text-xs tabular-nums">
        {v !== null ? `${roundMin(v)} นาที` : segment.suppressed ? SUPPRESSED_TEXT : "-"}
      </span>
    </div>
  );
}

const weekdayList = (items: HistoryWeekday[]): string => items.map((d) => `วัน${WEEKDAY_NAMES[d.weekday]}`).join(", ");
const hourList = (items: HistoryHour[]): string =>
  items.map(({ hour }) => `${String(hour).padStart(2, "0")}:00-${String(hour).padStart(2, "0")}:59 น.`).join(", ");

/** Which weekday and which hour of day wait longest. */
export function HistoryWhenSection({
  weekdays,
  hours,
  scopeLabel,
}: {
  weekdays: HistoryWeekday[];
  hours: HistoryHour[];
  scopeLabel: string;
}) {
  const days = [...weekdays].sort((a, b) => a.weekday - b.weekday);
  const allVals = days.flatMap((d) => [visibleAvg(d.screenToDoctor), visibleAvg(d.doctorToRx)]).filter((v): v is number => v !== null);
  const max = niceMax(Math.max(10, ...allVals));

  const slowScreen = slowestOf(days, (d) => visibleAvg(d.screenToDoctor));
  const slowRx = slowestOf(days, (d) => visibleAvg(d.doctorToRx));
  const shownHours = hours.filter((h) => h.seen > 0);
  const slowHour = slowestOf(shownHours, (h) => (h.suppressed ? null : h.avgMinutes));

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 [&>*]:min-w-0">
      <Card title="ช้าช่วงไหน: วันในสัปดาห์">
        <p className="mb-2 text-xs text-slate-500">ขอบเขต: {scopeLabel} · เฉลี่ยเป็นนาที นับเฉพาะวันที่มีข้อมูล</p>
        {days.length === 0 ? (
          <EmptyState message="ไม่มีข้อมูลรายวันในสัปดาห์" />
        ) : (
          <>
            <div className="space-y-3">
              {days.map((d) => (
                <div key={d.weekday} className="space-y-1 rounded-md border border-brand-100 p-2">
                  <div className="text-xs font-medium">
                    วัน{WEEKDAY_NAMES[d.weekday]}{" "}
                    <span className="font-normal text-slate-500">
                      ({fmtNum(d.days)} วันที่มีข้อมูล · พบแพทย์ {fmtNum(d.seen)} ราย)
                    </span>
                  </div>
                  <BarRow label="ซักประวัติ → พบแพทย์" segment={d.screenToDoctor} max={max} />
                  <BarRow label="พบแพทย์ → รับยา" segment={d.doctorToRx} max={max} />
                </div>
              ))}
            </div>
            <div className="mt-2 space-y-0.5 text-xs text-slate-700">
              {slowScreen ? (
                <p>
                  ซักประวัติ → พบแพทย์: ค่าเฉลี่ยสูงสุดในช่วงที่แสดงได้ คือ{weekdayList(slowScreen.items)} ({roundMin(slowScreen.value)} นาที)
                </p>
              ) : null}
              {slowRx ? (
                <p>
                  พบแพทย์ → รับยา: ค่าเฉลี่ยสูงสุดในช่วงที่แสดงได้ คือ{weekdayList(slowRx.items)} ({roundMin(slowRx.value)} นาที)
                </p>
              ) : null}
              <p className="text-slate-500">{SUPPRESSED_NOTE}</p>
            </div>
          </>
        )}
      </Card>
      <Card title="ช้าช่วงไหน: ชั่วโมงของวัน (ซักประวัติ → พบแพทย์)">
        <p className="mb-2 text-xs text-slate-500">
          ขอบเขต: {scopeLabel} · จัดตามชั่วโมงที่แพทย์เริ่มตรวจ ไม่ใช่ชั่วโมงที่ผู้ป่วยมาถึง · ไม่แสดงชั่วโมงที่ไม่มีผู้ป่วย
        </p>
        {shownHours.length === 0 ? (
          <EmptyState message="ไม่มีข้อมูลรายชั่วโมง" />
        ) : (
          <>
            <HistoryHourChart hours={hours} />
            {slowHour ? (
              <p className="mt-2 text-xs text-slate-700">
                ค่าเฉลี่ยสูงสุดในช่วงที่แสดงได้ คือชั่วโมง {hourList(slowHour.items)} ({roundMin(slowHour.value)} นาที)
              </p>
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}

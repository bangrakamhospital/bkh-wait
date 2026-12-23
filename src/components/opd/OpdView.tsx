import type { OpdBottleneck as Bottleneck } from "@/lib/opd/bottleneck-types";
import type { OpdBoard } from "@/lib/opd/types";
import type { OpdTodayStd as TodayStd } from "@/lib/opd/today-std-types";
import { fmtNum, fmtWait, waitTone } from "../format";
import { StatTile } from "../ui";
import { OpdClinicTable } from "./OpdClinicTable";
import { OpdFlowSection } from "./OpdFlowSection";
import { OpdHourlyChart } from "./OpdHourlyChart";
import { LabMark } from "./LabMark";
import { OpdBottleneck } from "./bottleneck/OpdBottleneck";
import { OpdTodayStd } from "./OpdTodayStd";

const minutes = (n: number | null): string => (n === null ? "-" : fmtNum(Math.round(n)));
/** Non-breaking spaces: a narrow tile wraps before "(", never inside it. */
const keep = (s: string): string => s.replace(/ /g, " ");
/** " (1 ชม. 10 นาที)" for 60 minutes or more, else "". */
const hours = (n: number | null): string => (n === null || Math.round(n) < 60 ? "" : ` ${keep(`(${fmtWait(n)})`)}`);
/** "93 นาที (1 ชม. 33 นาที)" */
const minutesText = (n: number | null): string => (n === null ? "-" : `${keep(`${minutes(n)} นาที`)}${hours(n)}`);

/**
 * todayStd: today's standard-query averages; bottleneck: the bottleneck of
 * today (db/024). undefined = that read failed (the rest of the board is unaffected).
 */
export function OpdView({ board, todayStd, bottleneck }: { board: OpdBoard; todayStd?: TodayStd | null; bottleneck?: Bottleneck | null }) {
  const t = board.totals;
  // The current counts (รอซักประวัติ / รอพบแพทย์ ...) live in the flow
  // section only, so the page shows one number per status. The tiles below
  // are cumulative / time measures of the doctor queue.
  return (
    <>
      <OpdFlowSection flow={board.flow} />

      {/* Where people wait now and since when (db/024), with the 3D hall of the waiting points. */}
      <OpdBottleneck bottleneck={bottleneck ?? null} failed={bottleneck === undefined} flow={board.flow} clinics={board.clinics} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="พบแพทย์แล้ววันนี้ (สะสม)"
          value={fmtNum(t.seenToday)}
          unit="ราย"
          tone="green"
          hint="แพทย์เปิดตรวจที่ห้องตรวจ ไม่รวม ER"
        />
        <StatTile
          label="ซักประวัติ → พบแพทย์ (มัธยฐาน)"
          empty={t.screenToDoctor.n === 0}
          value={t.screenToDoctor.n === 0 ? "ยังไม่มีผู้พบแพทย์" : minutes(t.screenToDoctor.medianMinutes)}
          unit={`นาที${hours(t.screenToDoctor.medianMinutes)}`}
          tone={t.screenToDoctor.medianMinutes === null ? "slate" : waitTone(t.screenToDoctor.medianMinutes)}
          hint={
            t.screenToDoctor.n === 0
              ? "ยังไม่มีการบันทึกพบแพทย์ของวันนี้"
              : `เฉลี่ย ${minutesText(t.screenToDoctor.avgMinutes)} · ${fmtNum(t.screenToDoctor.n)} ราย`
          }
        />
        <StatTile
          label="พบแพทย์ → รับยา (มัธยฐาน)"
          empty={t.doctorToRx.n === 0}
          value={t.doctorToRx.n === 0 ? "ยังไม่มีผู้รับยา" : minutes(t.doctorToRx.medianMinutes)}
          unit={`นาที${hours(t.doctorToRx.medianMinutes)}`}
          tone={t.doctorToRx.medianMinutes === null ? "slate" : waitTone(t.doctorToRx.medianMinutes)}
          hint={
            t.doctorToRx.n === 0
              ? "ห้องยายังไม่บันทึกส่งมอบยาของวันนี้"
              : `เฉลี่ย ${minutesText(t.doctorToRx.avgMinutes)} · ${fmtNum(t.doctorToRx.n)} ราย ที่รับยาแล้ว`
          }
        />
        <StatTile
          label="รอนานสุดขณะนี้ (หลังซักประวัติ)"
          value={t.longestScreenWaitMinutes === null ? "-" : fmtNum(Math.round(t.longestScreenWaitMinutes))}
          unit={`นาที${hours(t.longestScreenWaitMinutes)}`}
          tone={t.longestScreenWaitMinutes === null ? "slate" : waitTone(t.longestScreenWaitMinutes)}
          hint={
            <>
              ผู้ที่ซักประวัติแล้วและยังรอพบแพทย์
              {t.longestScreenWaitLab ? (
                <>
                  {" · "}
                  <LabMark withText />
                </>
              ) : null}
              {t.labWaiting !== null && t.labWaiting > 0 ? (
                <span className="whitespace-nowrap"> · รอผลแลป {fmtNum(t.labWaiting)} คน</span>
              ) : null}
              {t.labWaiting !== null && t.labWaiting > 0 && t.labDetail ? (
                <span className="block">
                  <span className="whitespace-nowrap">ยังไม่ได้รับสิ่งส่งตรวจ {fmtNum(t.labDetail.notReceived)}</span>
                  {" · "}
                  <span className="whitespace-nowrap">แลปกำลังทำ {fmtNum(t.labDetail.inLab)}</span>
                  {t.labDetail.avgSinceOrderMinutes !== null ? (
                    <>
                      {" · "}
                      <span className="whitespace-nowrap">
                        หลังสั่งแลป เฉลี่ย {minutesText(t.labDetail.avgSinceOrderMinutes)}
                      </span>{" "}
                      <span className="whitespace-nowrap">นานสุด {minutesText(t.labDetail.longestSinceOrderMinutes)}</span>
                    </>
                  ) : null}
                </span>
              ) : null}
            </>
          }
        />
      </div>

      <OpdClinicTable clinics={board.clinics} totals={t} asOf={board.asOf} />

      <OpdTodayStd std={todayStd ?? null} failed={todayStd === undefined} />


      <OpdHourlyChart points={board.hourly} />
    </>
  );
}

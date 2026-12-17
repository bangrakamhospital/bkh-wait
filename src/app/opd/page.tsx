import type { OpdBoard } from "@/lib/opd/types";
import { AutoRefresh } from "@/components/AutoRefresh";
import { getOpdBoard, STALE_AFTER_MS } from "@/lib/opd/board";
import { getOpdBottleneck } from "@/lib/opd/bottleneck";
import type { OpdBottleneck } from "@/lib/opd/bottleneck-types";
import { getOpdTodayStd } from "@/lib/opd/today-std";
import type { OpdTodayStd } from "@/lib/opd/today-std-types";
import { withClinicDisplayNames } from "@/lib/opd/clinic-name";
import { OpdTabs } from "@/components/opd/OpdTabs";
import { OpdView } from "@/components/opd/OpdView";
import { ErrorState } from "@/components/ui";

export const dynamic = "force-dynamic";

async function loadBoard(): Promise<OpdBoard | null> {
  try {
    return await getOpdBoard();
  } catch {
    return null;
  }
}

/** Today's standard-query averages (db/023); undefined when the read failed (the board is shown anyway). */
async function loadTodayStd(): Promise<OpdTodayStd | null | undefined> {
  try {
    return await getOpdTodayStd();
  } catch {
    return undefined;
  }
}

/** The bottleneck of today (db/024); undefined when the read failed (the board is shown anyway). */
async function loadBottleneck(): Promise<OpdBottleneck | null | undefined> {
  try {
    return await getOpdBottleneck();
  } catch {
    return undefined;
  }
}

export default async function OpdPage() {
  const [board, todayStd, bottleneck] = await Promise.all([loadBoard(), loadTodayStd(), loadBottleneck()]);
  if (!board) {
    return <ErrorState message="ไม่สามารถโหลดข้อมูลการรอพบแพทย์ได้ กรุณาลองใหม่อีกครั้ง" />;
  }

  return (
    <>
      <OpdTabs active="today" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-base font-semibold">
          การรอคอยการพบแพทย์แต่ละแผนก (ผู้ป่วยนอก)
          <span className="ml-2 text-xs font-normal text-slate-500">
            วันที่ {new Date(`${board.date}T00:00:00+07:00`).toLocaleDateString("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" })}
          </span>
        </h1>
        <AutoRefresh asOf={board.asOf} stale={board.stale} staleMinutes={STALE_AFTER_MS / 60_000} />
      </div>
      {/* Display names only (HOSxP notes in brackets left out); the APIs keep the full names. */}
      <OpdView board={{ ...board, clinics: withClinicDisplayNames(board.clinics) }} todayStd={todayStd} bottleneck={bottleneck} />
    </>
  );
}

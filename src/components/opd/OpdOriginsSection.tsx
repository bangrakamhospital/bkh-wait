"use client";

import { useState } from "react";

import type { LiveOrigins } from "@/lib/opd/origin-types";
import { fmtDateTime, fmtNum } from "../format";
import { EmptyState } from "../ui";
import { LiveOriginsNotes, isLiveOrigins, toRow } from "./OpdOriginsParts";
import { COMBINED, LONG_WAIT_HOURS, OpdOriginsTable } from "./OpdOriginsTable";
import {
  ALL,
  clinicOptions,
  combineLive,
  groupByClinic,
  originKey,
  originOptions,
  sortLive,
  validOr,
  ROOM_NOTE,
} from "./originFormat";
import { FilterSelect, InternalNotice, RefreshButton, StaffBody, StaffSection, useStaffFetch } from "./StaffData";

/**
 * Staff-only split of each exam room by origin department (RESTRICTED). Closed by
 * default; nothing is fetched or rendered until the user opens it, and closing it
 * unmounts the panel, which drops the data. Not part of any download.
 */

export function OpdOriginsSection({ asOf }: { asOf: string }) {
  const [open, setOpen] = useState(false);
  return (
    <StaffSection
      title="แยกตามแผนกต้นทาง (เฉพาะเจ้าหน้าที่)"
      intro="ดูว่าผู้ป่วยแต่ละห้องตรวจมาจากแผนกต้นทางใด และรอนานเท่าใด เปิดดูเมื่อต้องการเท่านั้น"
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <OriginsPanel tick={asOf} />
    </StaffSection>
  );
}

function OriginsPanel({ tick }: { tick: string }) {
  const { result, refreshing, reload } = useStaffFetch("/api/opd/origins", tick, isLiveOrigins);
  return (
    <>
      <InternalNotice />
      <StaffBody
        result={result}
        refreshing={refreshing}
        loginNext="/opd"
        loadingText="กำลังโหลดข้อมูลแยกตามแผนกต้นทาง..."
        errorText="โหลดข้อมูลแยกตามแผนกต้นทางไม่สำเร็จ กรุณาลองใหม่"
      >
        {(data) => <OriginsContent data={data} refreshing={refreshing} onRefresh={reload} />}
      </StaffBody>
      {result !== null && result.kind !== "ready" ? (
        <div>
          <RefreshButton onClick={reload} busy={refreshing} />
        </div>
      ) : null}
    </>
  );
}

function OriginsContent({
  data,
  refreshing,
  onRefresh,
}: {
  data: LiveOrigins;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [clinicSel, setClinicSel] = useState(ALL);
  const [originSel, setOriginSel] = useState(ALL);

  const rooms = clinicOptions(data.origins, "ทุกห้องตรวจ");
  const origins = originOptions(data.origins, "ทุกแผนกต้นทาง");
  const clinic = validOr(clinicSel, rooms);
  const origin = validOr(originSel, origins);

  const shown = data.origins.filter(
    (o) => (clinic === ALL || o.clinicCode === clinic) && (origin === ALL || originKey(o.originCode) === origin),
  );
  const groups = groupByClinic(sortLive(shown), rooms).map((g) => ({ ...g, items: g.items.map(toRow) }));
  const originName = origins.find((o) => o.value === origin)?.label ?? "";

  // One origin spread over several rooms: combined row (counts and over-limit summed, longest = max, averages weighted by n).
  const summary =
    origin !== ALL && groups.length > 1
      ? [
          {
            clinicCode: COMBINED,
            clinicName: "รวมทุกห้องที่แสดง",
            items: [{ key: "sum", label: originName, totals: combineLive(shown), approx: true }],
          },
        ]
      : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect label="ห้องตรวจ" value={clinic} onChange={setClinicSel} options={rooms} />
        <FilterSelect label="แผนกต้นทาง" value={origin} onChange={setOriginSel} options={origins} />
        <RefreshButton onClick={onRefresh} busy={refreshing} />
      </div>
      <p className="text-sm text-slate-700">{ROOM_NOTE}</p>
      <p className="text-sm text-slate-700">
        {data.asOf ? `ข้อมูล ณ ${fmtDateTime(data.asOf)} (ซิงก์จาก HOSxP) · อัปเดตเองเมื่อข้อมูลหลักของหน้านี้เปลี่ยน` : "ยังไม่มีข้อมูลที่ซิงก์วันนี้"}
      </p>

      {data.origins.length === 0 ? (
        <EmptyState message="ยังไม่มีข้อมูลแยกตามแผนกต้นทางของวันนี้" />
      ) : shown.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลตามตัวกรองที่เลือก" />
      ) : (
        <>
          {summary ? (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">
                สรุป {originName} จาก {fmtNum(groups.length)} ห้องตรวจ
              </h3>
              <OpdOriginsTable caption={`สรุป ${originName} รวมทุกห้องตรวจที่แสดง`} groups={summary} />
              <p className="text-sm text-slate-700">
                ผลรวมของจำนวนคน และจำนวนที่รอเกิน {LONG_WAIT_HOURS} ชม. · นานสุด = ค่าสูงสุดของทุกห้อง · ค่าเฉลี่ยเป็นค่าประมาณ คิดตามจำนวนคนของแต่ละห้อง เพราะค่าเฉลี่ยรายห้องปัดเป็นนาทีแล้ว
              </p>
            </div>
          ) : null}
          <OpdOriginsTable caption="จำนวนผู้ป่วยและเวลารอ แยกตามห้องตรวจและแผนกต้นทาง วันนี้" groups={groups} />
        </>
      )}

      <LiveOriginsNotes />
    </div>
  );
}

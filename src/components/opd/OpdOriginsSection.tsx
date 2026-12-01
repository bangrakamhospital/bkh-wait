"use client";

import { useState } from "react";

import type { LiveOrigin, LiveOrigins } from "@/lib/opd/origin-types";
import { fmtDateTime, fmtNum } from "../format";
import { EmptyState } from "../ui";
import { COMBINED, LONG_WAIT_HOURS, OpdOriginsTable, type LiveRow } from "./OpdOriginsTable";
import {
  ALL,
  clinicOptions,
  combineLive,
  groupByClinic,
  originKey,
  originLabel,
  originOptions,
  sortLive,
  validOr,
  type ClinicRef,
} from "./originFormat";
import { FilterSelect, InternalNotice, RefreshButton, StaffBody, StaffSection, useStaffFetch } from "./StaffData";

/**
 * Staff-only split of each exam room by origin department (RESTRICTED). Closed by
 * default; nothing is fetched or rendered until the user opens it, and closing it
 * unmounts the panel, which drops the data. Not part of any download.
 */

function isLiveOrigins(d: unknown): d is LiveOrigins {
  return typeof d === "object" && d !== null && Array.isArray((d as { origins?: unknown }).origins);
}

const toRow = (o: LiveOrigin): LiveRow => ({
  key: `${o.clinicCode}|${originKey(o.originCode)}`,
  label: originLabel(o.originName, o.originCode),
  totals: o,
  approx: false,
});

export function OpdOriginsSection({ asOf, clinics }: { asOf: string; clinics: ClinicRef[] }) {
  const [open, setOpen] = useState(false);
  return (
    <StaffSection
      title="แยกตามแผนกต้นทาง (เฉพาะเจ้าหน้าที่)"
      intro="ดูว่าผู้ป่วยแต่ละห้องตรวจมาจากแผนกต้นทางใด และรอนานเท่าใด เปิดดูเมื่อต้องการเท่านั้น"
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <OriginsPanel tick={asOf} clinics={clinics} />
    </StaffSection>
  );
}

function OriginsPanel({ tick, clinics }: { tick: string; clinics: ClinicRef[] }) {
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
        {(data) => <OriginsContent data={data} clinics={clinics} refreshing={refreshing} onRefresh={reload} />}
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
  clinics,
  refreshing,
  onRefresh,
}: {
  data: LiveOrigins;
  clinics: ClinicRef[];
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [clinicSel, setClinicSel] = useState(ALL);
  const [originSel, setOriginSel] = useState(ALL);

  const rooms = clinicOptions(data.origins, clinics, "ทุกห้องตรวจ");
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

      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>เรียงแผนกต้นทางที่มีผู้รอเกิน {LONG_WAIT_HOURS} ชม. มากสุดก่อน แล้วตามด้วยจำนวนผู้รอ</li>
        <li>เวลารอสองช่วงเริ่มนับคนละจุด จึงไม่ควรนำมาบวกกัน</li>
        <li>
          รอซักประวัตินับจากเวลาลงทะเบียน ถ้าเปิด visit ล่วงหน้าเพื่อไปให้บริการนอกสถานที่ ต้องบันทึกใน HOSxP ว่าเป็นนอกสถานที่ตั้งแต่เปิด visit ไม่เช่นนั้นจะถูกนับเป็นผู้รอ
        </li>
        <li>ผู้ที่บันทึกว่ารับบริการนอกสถานที่ จะไม่นับในเวลารอและไม่นับเป็นผู้พบแพทย์ในตารางนี้</li>
        <li>รอพบแพทย์นับจากเวลาซักประวัติ ถ้าไม่มีเวลาซักประวัติจะนับจากเวลาลงทะเบียน</li>
        <li>ออกจากคิวโดยไม่มีบันทึกพบแพทย์ ไม่จำเป็นต้องเป็นความผิดพลาด ควรสอบถามคลินิกก่อนสรุป</li>
        <li>ไม่นับ visit ที่ลงทะเบียนเกิน 8 ชม. เป็นผู้รอ เช่นเดียวกับตารางด้านบน</li>
        <li>แผนกต้นทางคือข้อมูลใน HOSxP ณ เวลาซิงก์ และอาจเปลี่ยนได้</li>
      </ul>
    </div>
  );
}

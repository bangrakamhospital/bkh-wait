"use client";

import { useState } from "react";

import { EmptyState } from "../../ui";
import {
  ALL,
  clinicOptions,
  groupByClinic,
  originKey,
  originOptions,
  validOr,
  ROOM_NOTE,
  type Group,
} from "../originFormat";
import { FilterSelect, InternalNotice, RefreshButton, StaffBody, StaffSection, useStaffFetch } from "../StaffData";
import {
  HistoryOriginsNotes,
  OriginsTables,
  PeriodNotice,
  apiUrl,
  isHistoryOrigins,
  loginNextFor,
  sortRows,
  toRow,
  type OkData,
  type Row,
} from "./HistoryOriginsView";

/**
 * Staff-only six-line summary per exam room and origin department for the selected
 * period (RESTRICTED). Closed by default; loaded when opened; the parent keys it by
 * the period, so a period change closes it and drops the data. Averages are never
 * combined across origins or rooms here.
 */

export function HistoryOriginsSection({ baseQuery }: { baseQuery: string }) {
  const [open, setOpen] = useState(false);
  return (
    <StaffSection
      title="แยกตามแผนกต้นทาง (เฉพาะเจ้าหน้าที่)"
      intro="ระยะเวลาเฉลี่ยของแต่ละขั้นตอน แยกตามห้องตรวจและแผนกต้นทาง ในช่วงที่เลือก (ทั้งวัน ทุกกลุ่มผู้ป่วย ไม่ขึ้นกับตัวกรอง)"
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <OriginsPanel baseQuery={baseQuery} />
    </StaffSection>
  );
}

function OriginsPanel({ baseQuery }: { baseQuery: string }) {
  const { result, refreshing, reload } = useStaffFetch(apiUrl(baseQuery), "", isHistoryOrigins);
  const loginNext = loginNextFor(baseQuery);
  return (
    <>
      <InternalNotice />
      <StaffBody
        result={result}
        refreshing={refreshing}
        loginNext={loginNext}
        loadingText="กำลังโหลดข้อมูลแยกตามแผนกต้นทาง..."
        errorText="โหลดข้อมูลแยกตามแผนกต้นทางไม่สำเร็จ กรุณาลองใหม่"
      >
        {(data) =>
          data.status === "ok" ? (
            <OriginsContent data={data} />
          ) : (
            <EmptyState message={data.message || "ไม่มีข้อมูลแยกตามแผนกต้นทางในช่วงนี้"} />
          )
        }
      </StaffBody>
      {result !== null && result.kind !== "ready" ? (
        <div>
          <RefreshButton onClick={reload} busy={refreshing} />
        </div>
      ) : null}
    </>
  );
}

function OriginsContent({ data }: { data: OkData }) {
  const [clinicSel, setClinicSel] = useState(ALL);
  const [originSel, setOriginSel] = useState(ALL);

  const rooms = clinicOptions(data.origins, "ทุกห้องตรวจ");
  const origins = originOptions(data.origins, "ทุกแผนกต้นทาง");
  const clinic = validOr(clinicSel, rooms);
  const origin = validOr(originSel, origins);

  const shown = data.origins.filter(
    (o) => (clinic === ALL || o.clinicCode === clinic) && (origin === ALL || originKey(o.originCode) === origin),
  );
  const rows = shown.map((o) => ({ clinicCode: o.clinicCode, row: toRow(o) }));
  const groups: Group<Row>[] = groupByClinic(rows, rooms).map((g) => ({
    ...g,
    items: sortRows(g.items.map((i) => i.row)),
  }));

  return (
    <div className="space-y-3">
      <PeriodNotice data={data} />

      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect label="ห้องตรวจ" value={clinic} onChange={setClinicSel} options={rooms} />
        <FilterSelect label="แผนกต้นทาง" value={origin} onChange={setOriginSel} options={origins} />
      </div>
      <p className="text-sm text-slate-700">{ROOM_NOTE}</p>

      {data.origins.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลแยกตามแผนกต้นทางในช่วงนี้" />
      ) : groups.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลตามตัวกรองที่เลือก" />
      ) : (
        <OriginsTables groups={groups} caption="ระยะเวลาเฉลี่ยของแต่ละขั้นตอนการบริการ แยกตามห้องตรวจและแผนกต้นทาง (นาที)" />
      )}

      <HistoryOriginsNotes />
    </div>
  );
}

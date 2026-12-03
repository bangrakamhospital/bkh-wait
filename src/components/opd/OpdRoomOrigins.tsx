"use client";

import type { ReactNode } from "react";

import type { LiveOrigins } from "@/lib/opd/origin-types";
import { fmtDateTime } from "../format";
import { EmptyState } from "../ui";
import { LiveOriginsNotes, isLiveOrigins, toRow } from "./OpdOriginsParts";
import { OpdOriginsTable } from "./OpdOriginsTable";
import { sortLive } from "./originFormat";
import { InternalNotice, RefreshButton, RoomDialogProvider, StaffBody, StaffDialog, useStaffFetch, type RoomTarget } from "./StaffData";

/**
 * Click a room name in the live clinic table: a dialog with that room's origin
 * departments (RESTRICTED). The dialog (and its fetch) exists only while open; it
 * refetches when the board's asOf changes and on the refresh button; the data
 * lives only in its state and is gone when it closes.
 */

export function OpdRoomOriginsProvider({ asOf, children }: { asOf: string; children: ReactNode }) {
  return (
    <RoomDialogProvider render={(target, close) => <RoomDialog key={target.clinicCode} target={target} asOf={asOf} onClose={close} />}>
      {children}
    </RoomDialogProvider>
  );
}

function RoomDialog({ target, asOf, onClose }: { target: RoomTarget; asOf: string; onClose: () => void }) {
  const { result, refreshing, reload } = useStaffFetch("/api/opd/origins", asOf, isLiveOrigins);
  return (
    <StaffDialog title={`แผนกต้นทาง · ${target.clinicName}`} subtitle="ผู้ป่วยวันนี้ แยกตามแผนกต้นทาง (เฉพาะเจ้าหน้าที่)" onClose={onClose}>
      <InternalNotice />
      <StaffBody
        result={result}
        refreshing={refreshing}
        loginNext="/opd"
        loadingText="กำลังโหลดข้อมูลแยกตามแผนกต้นทาง..."
        errorText="โหลดข้อมูลแยกตามแผนกต้นทางไม่สำเร็จ กรุณาลองใหม่"
      >
        {(data) => <RoomContent data={data} target={target} refreshing={refreshing} onRefresh={reload} />}
      </StaffBody>
      {result !== null && result.kind !== "ready" ? <RefreshButton onClick={reload} busy={refreshing} /> : null}
    </StaffDialog>
  );
}

function RoomContent({
  data,
  target,
  refreshing,
  onRefresh,
}: {
  data: LiveOrigins;
  target: RoomTarget;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const rows = sortLive(data.origins.filter((o) => o.clinicCode === target.clinicCode));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <RefreshButton onClick={onRefresh} busy={refreshing} />
        <p className="text-sm text-slate-700">
          {data.asOf ? `ข้อมูล ณ ${fmtDateTime(data.asOf)} (ซิงก์จาก HOSxP) · อัปเดตเองเมื่อข้อมูลหลักของหน้านี้เปลี่ยน` : "ยังไม่มีข้อมูลที่ซิงก์วันนี้"}
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลแยกตามแผนกต้นทางของห้องนี้วันนี้" />
      ) : (
        <OpdOriginsTable
          caption={`จำนวนผู้ป่วยและเวลารอ แยกตามแผนกต้นทาง ห้อง ${target.clinicName} วันนี้`}
          groups={[{ clinicCode: target.clinicCode, clinicName: target.clinicName, items: rows.map(toRow) }]}
        />
      )}
      <LiveOriginsNotes />
    </div>
  );
}

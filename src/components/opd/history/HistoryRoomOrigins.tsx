"use client";

import { useState, type ReactNode } from "react";

import type { HistoryOrigins } from "@/lib/opd/origin-types";
import { EmptyState } from "../../ui";
import { InternalNotice, RefreshButton, RoomDialogProvider, StaffBody, StaffDialog, useStaffFetch, type RoomTarget } from "../StaffData";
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
} from "./HistoryOriginsView";

/**
 * Click a room name in the public "แยกตามแผนก" table: a dialog with that room's
 * origin departments for the page's period (RESTRICTED, staff only). Fetched only
 * when a dialog opens; the response is kept for the same period only (so another
 * room does not refetch) and is dropped when this provider unmounts or the period
 * changes. Never in props, URLs or storage.
 */

export function HistoryRoomOriginsProvider({ baseQuery, children }: { baseQuery: string; children: ReactNode }) {
  const url = apiUrl(baseQuery);
  const [cache, setCache] = useState<{ url: string; data: HistoryOrigins } | null>(null);
  return (
    <RoomDialogProvider
      render={(target, close) => (
        <RoomDialog
          key={target.clinicCode}
          target={target}
          url={url}
          baseQuery={baseQuery}
          seed={cache && cache.url === url ? cache.data : null}
          onData={(data) => setCache({ url, data })}
          onClose={close}
        />
      )}
    >
      {children}
    </RoomDialogProvider>
  );
}

function RoomDialog({
  target,
  url,
  baseQuery,
  seed,
  onData,
  onClose,
}: {
  target: RoomTarget;
  url: string;
  baseQuery: string;
  seed: HistoryOrigins | null;
  onData: (d: HistoryOrigins) => void;
  onClose: () => void;
}) {
  const { result, refreshing, reload } = useStaffFetch(url, "", isHistoryOrigins, { seed, onReady: onData });
  return (
    <StaffDialog title={`แผนกต้นทาง · ${target.clinicName}`} subtitle="ระยะเวลาเฉลี่ยของแต่ละขั้นตอน ในช่วงที่เลือก ทั้งวัน ทุกกลุ่มผู้ป่วย ไม่ขึ้นกับตัวกรอง (เฉพาะเจ้าหน้าที่)" onClose={onClose}>
      <InternalNotice />
      <StaffBody
        result={result}
        refreshing={refreshing}
        loginNext={loginNextFor(baseQuery)}
        loadingText="กำลังโหลดข้อมูลแยกตามแผนกต้นทาง..."
        errorText="โหลดข้อมูลแยกตามแผนกต้นทางไม่สำเร็จ กรุณาลองใหม่"
      >
        {(data) =>
          data.status === "ok" ? (
            <RoomContent data={data} target={target} />
          ) : (
            <EmptyState message={data.message || "ไม่มีข้อมูลแยกตามแผนกต้นทางในช่วงนี้"} />
          )
        }
      </StaffBody>
      {result !== null && result.kind !== "ready" ? <RefreshButton onClick={reload} busy={refreshing} /> : null}
    </StaffDialog>
  );
}

function RoomContent({ data, target }: { data: OkData; target: RoomTarget }) {
  const rows = sortRows(data.origins.filter((o) => o.clinicCode === target.clinicCode).map(toRow));
  return (
    <div className="space-y-3">
      <PeriodNotice data={data} />
      {rows.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลแยกตามแผนกต้นทางของห้องนี้ในช่วงนี้" />
      ) : (
        <OriginsTables
          groups={[{ clinicCode: target.clinicCode, clinicName: target.clinicName, items: rows }]}
          caption={`ระยะเวลาเฉลี่ยของแต่ละขั้นตอนการบริการ แยกตามแผนกต้นทาง ห้อง ${target.clinicName} (นาที)`}
        />
      )}
      <HistoryOriginsNotes />
    </div>
  );
}

"use client";

import { useState } from "react";

import type { HistorySteps } from "@/lib/opd/history-types";
import type { HistoryOrigin, HistoryOrigins } from "@/lib/opd/origin-types";
import { fmtNum } from "../../format";
import { EmptyState } from "../../ui";
import {
  ALL,
  clinicOptions,
  groupByClinic,
  originKey,
  originLabel,
  originOptions,
  validOr,
  type ClinicRef,
  type Group,
} from "../originFormat";
import { FilterSelect, InternalNotice, RefreshButton, StaffBody, StaffSection, WarnText, useStaffFetch } from "../StaffData";
import { StepsCardBody, StepsColGroup, StepsRowCells, StepsTableHead } from "./HistoryStepsParts";
import { fmtPeriodRange } from "./historyFormat";

/**
 * Staff-only six-line summary per exam room and origin department for the selected
 * period (RESTRICTED). Closed by default; loaded when opened; the parent keys it by
 * the period, so a period change closes it and drops the data. Averages are never
 * combined across origins or rooms here.
 */

/** Only these period parameters are sent, taken from what the page already passes. */
const PERIOD_KEYS = ["mode", "date", "from", "to", "month", "y"] as const;

const NO_DATA_TEXT = "ไม่มีข้อมูลเวลาครบทุกขั้นตอน";
const FEW_TEXT = "น้อยกว่า 5 ราย ใช้ดูรายกรณี ไม่ควรสรุปเป็นค่าเฉลี่ย";

function isHistoryOrigins(d: unknown): d is HistoryOrigins {
  if (typeof d !== "object" || d === null) return false;
  const o = d as { status?: unknown; origins?: unknown };
  return o.status === "ok" ? Array.isArray(o.origins) : o.status === "invalid" || o.status === "empty";
}

function apiUrl(baseQuery: string): string {
  const src = new URLSearchParams(baseQuery);
  const q = new URLSearchParams();
  for (const k of PERIOD_KEYS) {
    const v = src.get(k);
    if (v) q.set(k, v);
  }
  const s = q.toString();
  return s ? `/api/opd/history/origins?${s}` : "/api/opd/history/origins";
}

export function HistoryOriginsSection({ baseQuery, clinics }: { baseQuery: string; clinics: ClinicRef[] }) {
  const [open, setOpen] = useState(false);
  return (
    <StaffSection
      title="แยกตามแผนกต้นทาง (เฉพาะเจ้าหน้าที่)"
      intro="ระยะเวลาเฉลี่ยของแต่ละขั้นตอน แยกตามห้องตรวจและแผนกต้นทาง ในช่วงที่เลือก"
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <OriginsPanel baseQuery={baseQuery} clinics={clinics} />
    </StaffSection>
  );
}

function OriginsPanel({ baseQuery, clinics }: { baseQuery: string; clinics: ClinicRef[] }) {
  const { result, refreshing, reload } = useStaffFetch(apiUrl(baseQuery), "", isHistoryOrigins);
  const q = new URLSearchParams(baseQuery).toString();
  const loginNext = encodeURIComponent(q ? `/opd/history?${q}` : "/opd/history");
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
            <OriginsContent data={data} clinics={clinics} />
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

type Row = { key: string; label: string; st: HistorySteps };
type OkData = Extract<HistoryOrigins, { status: "ok" }>;

/** A staff row is never suppressed: if the server says so anyway, treat it as "no complete data". */
function toRow(o: HistoryOrigin): Row {
  const st: HistorySteps = o.steps.suppressed
    ? { steps: null, totalMinutes: null, n: 0, base: o.steps.base, suppressed: false }
    : o.steps;
  return { key: `${o.clinicCode}|${originKey(o.originCode)}`, label: originLabel(o.originName, o.originCode), st };
}

const hasData = (st: HistorySteps): boolean => (st.n ?? 0) > 0 && st.steps !== null && st.totalMinutes !== null;
const isFew = (st: HistorySteps): boolean => st.n !== null && st.n >= 1 && st.n <= 4;

function FewNote({ st }: { st: HistorySteps }) {
  return isFew(st) ? <span className="mt-1 block text-xs text-amber-900">{FEW_TEXT}</span> : null;
}

function OriginsContent({ data, clinics }: { data: OkData; clinics: ClinicRef[] }) {
  const [clinicSel, setClinicSel] = useState(ALL);
  const [originSel, setOriginSel] = useState(ALL);

  const rooms = clinicOptions(data.origins, clinics, "ทุกห้องตรวจ");
  const origins = originOptions(data.origins, "ทุกแผนกต้นทาง");
  const clinic = validOr(clinicSel, rooms);
  const origin = validOr(originSel, origins);

  const shown = data.origins.filter(
    (o) => (clinic === ALL || o.clinicCode === clinic) && (origin === ALL || originKey(o.originCode) === origin),
  );
  const rows = shown.map((o) => ({ clinicCode: o.clinicCode, row: toRow(o) }));
  const groups: Group<Row>[] = groupByClinic(rows, rooms).map((g) => ({
    ...g,
    items: g.items
      .map((i) => i.row)
      .sort((a, b) => b.st.base - a.st.base || a.label.localeCompare(b.label, "th")),
  }));
  const missingDays = Math.max(0, data.daysWithSteps - data.daysWithOrigins);

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-sm text-slate-700">
        <p>
          ช่วงที่แสดง: {data.period.label} ({fmtPeriodRange(data.period.from, data.period.to)})
        </p>
        {data.daysWithOrigins === 0 ? (
          <WarnText>ยังไม่ได้คำนวณข้อมูลแยกตามแผนกต้นทางของช่วงนี้</WarnText>
        ) : missingDays > 0 ? (
          <WarnText>
            มี {fmtNum(missingDays)} วัน จาก {fmtNum(data.daysWithSteps)} วันที่มีข้อมูลเวลา ที่ยังไม่นับในตารางนี้ (ใช้ข้อมูล {fmtNum(data.daysWithOrigins)} วัน)
          </WarnText>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <FilterSelect label="ห้องตรวจ" value={clinic} onChange={setClinicSel} options={rooms} />
        <FilterSelect label="แผนกต้นทาง" value={origin} onChange={setOriginSel} options={origins} />
      </div>

      {data.origins.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลแยกตามแผนกต้นทางในช่วงนี้" />
      ) : groups.length === 0 ? (
        <EmptyState message="ไม่มีข้อมูลตามตัวกรองที่เลือก" />
      ) : (
        <>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full table-fixed border-collapse text-sm">
              <caption className="sr-only">ระยะเวลาเฉลี่ยของแต่ละขั้นตอนการบริการ แยกตามห้องตรวจและแผนกต้นทาง (นาที)</caption>
              <StepsColGroup firstWidth="w-[18%]" />
              <StepsTableHead firstLabel="แผนกต้นทาง" />
              {groups.map((g) => (
                <tbody key={g.clinicCode} className="divide-y divide-brand-100">
                  <tr className="bg-brand-50">
                    <th scope="rowgroup" colSpan={8} className="px-1.5 py-2 text-left font-semibold">
                      ห้องตรวจ: {g.clinicName}
                    </th>
                  </tr>
                  {g.items.map((r) => (
                    <tr key={r.key}>
                      <th scope="row" className="px-1.5 py-2 text-left font-medium">
                        {r.label}
                      </th>
                      <StepsRowCells st={r.st} ok={hasData(r.st)} emptyText={NO_DATA_TEXT} countExtra={<FewNote st={r.st} />} />
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
          <div className="space-y-3 lg:hidden">
            {groups.map((g) => (
              <div key={g.clinicCode} className="space-y-2">
                <h3 className="text-base font-semibold">ห้องตรวจ: {g.clinicName}</h3>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {g.items.map((r) => (
                    <li key={r.key} className="rounded-md border border-brand-100 p-3">
                      <h4 className="text-base font-semibold">{r.label}</h4>
                      <StepsCardBody st={r.st} ok={hasData(r.st)} emptyText={NO_DATA_TEXT} countExtra={<FewNote st={r.st} />} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}

      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>
          จำนวนผู้ป่วยแยกตามแผนกต้นทางของแต่ละห้อง อาจต่างจากตารางแผนกด้านบนเล็กน้อย สำหรับวันที่มีการคำนวณใหม่ภายหลัง
        </li>
        <li>ค่าเฉลี่ยของแต่ละแผนกต้นทางนำมารวมหรือเฉลี่ยต่อกันไม่ได้ จึงแสดงแยกรายห้องและรายแผนกต้นทาง</li>
        <li>ข้อมูลจากแผนกต้นทางที่มีผู้ป่วยน้อยกว่า 5 ราย ใช้ดูรายกรณี ไม่ควรสรุปเป็นค่าเฉลี่ย</li>
      </ul>
    </div>
  );
}

import type { HistorySteps } from "@/lib/opd/history-types";
import type { HistoryOrigin, HistoryOrigins } from "@/lib/opd/origin-types";
import { fmtNum } from "../../format";
import { originKey, originLabel, type Group } from "../originFormat";
import { WarnText } from "../StaffData";
import { StepsCardBody, StepsColGroup, StepsRowCells, StepsTableHead } from "./HistoryStepsParts";
import { fmtPeriodRange } from "./historyFormat";

/**
 * Pieces shared by the staff-only history origin section and the per-room dialog
 * (RESTRICTED data: rendered only inside those client components, never on a public page).
 */

/** Only these period parameters are sent, taken from what the page already passes. */
const PERIOD_KEYS = ["mode", "date", "from", "to", "month", "y"] as const;

export const NO_DATA_TEXT = "ไม่มีข้อมูลเวลาครบทุกขั้นตอน";
const FEW_TEXT = "น้อยกว่า 5 ราย ใช้ดูรายกรณี ไม่ควรสรุปเป็นค่าเฉลี่ย";

export function isHistoryOrigins(d: unknown): d is HistoryOrigins {
  if (typeof d !== "object" || d === null) return false;
  const o = d as { status?: unknown; origins?: unknown };
  return o.status === "ok" ? Array.isArray(o.origins) : o.status === "invalid" || o.status === "empty";
}

export function apiUrl(baseQuery: string): string {
  const src = new URLSearchParams(baseQuery);
  const q = new URLSearchParams();
  for (const k of PERIOD_KEYS) {
    const v = src.get(k);
    if (v) q.set(k, v);
  }
  const s = q.toString();
  return s ? `/api/opd/history/origins?${s}` : "/api/opd/history/origins";
}

/** Login link target: back to this page and period. */
export function loginNextFor(baseQuery: string): string {
  const q = new URLSearchParams(baseQuery).toString();
  return encodeURIComponent(q ? `/opd/history?${q}` : "/opd/history");
}

export type Row = { key: string; label: string; st: HistorySteps };
export type OkData = Extract<HistoryOrigins, { status: "ok" }>;

/** A staff row is never suppressed: if the server says so anyway, treat it as "no complete data". */
export function toRow(o: HistoryOrigin): Row {
  const st: HistorySteps = o.steps.suppressed
    ? { steps: null, totalMinutes: null, n: 0, base: o.steps.base, suppressed: false }
    : o.steps;
  return { key: `${o.clinicCode}|${originKey(o.originCode)}`, label: originLabel(o.originName, o.originCode), st };
}

/** Most patients first, then by name. */
export const sortRows = (rows: Row[]): Row[] =>
  [...rows].sort((a, b) => b.st.base - a.st.base || a.label.localeCompare(b.label, "th"));

const hasData = (st: HistorySteps): boolean => (st.n ?? 0) > 0 && st.steps !== null && st.totalMinutes !== null;
const isFew = (st: HistorySteps): boolean => st.n !== null && st.n >= 1 && st.n <= 4;

function FewNote({ st }: { st: HistorySteps }) {
  return isFew(st) ? <span className="mt-1 block text-xs text-amber-900">{FEW_TEXT}</span> : null;
}

/** Period line and the days-not-included warnings. */
export function PeriodNotice({ data }: { data: OkData }) {
  const missingDays = Math.max(0, data.daysWithSteps - data.daysWithOrigins);
  return (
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
  );
}

/** Table from lg up, cards below, rooms as groups. */
export function OriginsTables({ groups, caption }: { groups: Group<Row>[]; caption: string }) {
  return (
    <>
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full table-fixed border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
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
  );
}

export function HistoryOriginsNotes() {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
      <li>
        จำนวนผู้ป่วยแยกตามแผนกต้นทางของแต่ละห้อง อาจต่างจากตารางแผนกด้านบนเล็กน้อย สำหรับวันที่มีการคำนวณใหม่ภายหลัง
      </li>
      <li>ค่าเฉลี่ยของแต่ละแผนกต้นทางนำมารวมหรือเฉลี่ยต่อกันไม่ได้ จึงแสดงแยกรายห้องและรายแผนกต้นทาง</li>
      <li>ข้อมูลจากแผนกต้นทางที่มีผู้ป่วยน้อยกว่า 5 ราย ใช้ดูรายกรณี ไม่ควรสรุปเป็นค่าเฉลี่ย</li>
    </ul>
  );
}

import {
  LAB_TAT_ROWS,
  LAB_TAT_SEGMENTS,
  PROVINCIAL_PERIODS,
  STEPS_GROUPS,
  type HistoryLabTat as LabTat,
  type HistoryStepsFilter,
  type LabTatCell,
  type LabTatRowKey,
  type LabTatSegment,
  type StepsGroupKey,
} from "@/lib/opd/history-types";
import { fmtNum } from "../../format";
import { Card } from "../../ui";
import {
  LAB_TAT_NOTES,
  SUPPRESSED_NOTE,
  SUPPRESSED_TEXT,
  XRAY_TAT_NOTES,
  fmtMin1,
  hoursText1,
  labTatDaysNote,
  pctText,
} from "./historyFormat";

const numCell = "px-1.5 py-2 text-right tabular-nums";
const head = "px-1.5 py-2 text-right align-bottom font-semibold";
const unitText = "block text-xs font-normal text-slate-600";

/** "63.1" with "(1 ชม. 3 นาที)" below from 60 minutes on; "ปกปิด" / "-" without a value. */
function Minutes({ s, strong = false, unit = false }: { s: LabTatSegment; strong?: boolean; unit?: boolean }) {
  if (s.suppressed) return <span className="text-slate-600">{SUPPRESSED_TEXT}</span>;
  if (s.avgMinutes === null) return <span className="text-slate-600">-</span>;
  const long = hoursText1(s.avgMinutes);
  return (
    <>
      <span className={strong ? "font-bold text-brand-700" : undefined}>{fmtMin1(s.avgMinutes)}</span>
      {unit ? <span className="text-xs font-normal text-slate-600"> นาที</span> : null}
      {long ? <span className={unitText}>({long})</span> : null}
    </>
  );
}

const share = (s: LabTatSegment, k: "over60Pct" | "over120Pct"): string => (s.suppressed ? SUPPRESSED_TEXT : pctText(s[k]));

/** Visits with a lab order, and how many have the whole time (order -> result). */
function LabCount({ c }: { c: LabTatCell }) {
  return (
    <>
      <span className="block font-semibold tabular-nums">{fmtNum(c.labVisits)}</span>
      <span className={unitText}>
        ได้ผลครบ {c.total.n === null ? SUPPRESSED_TEXT : fmtNum(c.total.n)}
        {c.total.dropped ? ` · ตัดออก ${fmtNum(c.total.dropped)}` : ""}
      </span>
    </>
  );
}

function LabRowCells({ c }: { c: LabTatCell }) {
  return (
    <>
      <td className={numCell}>
        <LabCount c={c} />
      </td>
      {LAB_TAT_SEGMENTS.map((seg) => (
        <td key={seg.key} className={`${numCell} ${seg.key === "total" ? "bg-brand-50" : ""}`}>
          <Minutes s={c[seg.key]} strong={seg.key === "total"} />
        </td>
      ))}
      <td className={numCell}>{share(c.total, "over60Pct")}</td>
      <td className={numCell}>{share(c.total, "over120Pct")}</td>
    </>
  );
}

/** Marks the row of the patient group chosen in the filter card (it highlights, it does not filter). */
const MATCH_ROW = "bg-amber-50";
const MATCH_TEXT = "ตามกลุ่มที่เลือก";

function RowLabel({ label, match }: { label: string; match: boolean }) {
  return (
    <>
      {label}
      {match ? <span className="block text-xs font-normal text-amber-900">{MATCH_TEXT}</span> : null}
    </>
  );
}

/** One group as a card (phones and tablets). */
function LabCard({ label, c, total = false, match = false }: { label: string; c: LabTatCell; total?: boolean; match?: boolean }) {
  return (
    <li
      className={`rounded-md border p-3 ${total ? "border-brand-200 bg-brand-50" : match ? `border-amber-300 ${MATCH_ROW}` : "border-brand-100"}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={`text-sm ${total ? "font-bold" : "font-semibold"}`}>
          <RowLabel label={label} match={match} />
        </h3>
        <span className="text-right text-sm">
          <LabCount c={c} />
        </span>
      </div>
      <dl className="mt-1 divide-y divide-brand-100 text-sm">
        {LAB_TAT_SEGMENTS.map((seg) => (
          <div key={seg.key} className={`flex items-baseline justify-between gap-3 py-1 ${seg.key === "total" ? "font-bold" : ""}`}>
            <dt>{seg.label}</dt>
            <dd className="text-right tabular-nums">
              <Minutes s={c[seg.key]} strong={seg.key === "total"} unit />
            </dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 py-1">
          <dt>รวมเกิน 60 / 120 นาที</dt>
          <dd className="text-right tabular-nums">
            {share(c.total, "over60Pct")} / {share(c.total, "over120Pct")}
          </dd>
        </div>
      </dl>
    </li>
  );
}

/** X-ray request -> accepted, one line per group (fits a phone). */
function XrayBlock({ rows }: { rows: { label: string; c: LabTatCell; total?: boolean; match?: boolean }[] }) {
  return (
    <section aria-labelledby="xray-tat-title" className="mt-4 rounded-md border border-brand-100 p-3">
      <h3 id="xray-tat-title" className="text-sm font-semibold">
        X-ray: ขอ → รับเข้าห้อง X-ray
      </h3>
      <p className="mt-0.5 text-xs text-slate-700">HOSxP ยังไม่มีเวลาได้ผล X-ray จึงแสดงได้ถึงเวลาที่รับคำขอเท่านั้น</p>
      <table className="mt-2 w-full border-collapse text-sm">
        <caption className="sr-only">เวลาเฉลี่ยจากขอ X-ray ถึงรับเข้าห้อง (นาที)</caption>
        <thead>
          <tr className="border-b-2 border-brand-200 text-slate-700">
            <th scope="col" className="px-1.5 py-2 text-left align-bottom font-semibold">
              กลุ่ม
            </th>
            <th scope="col" className={head}>
              ผู้ป่วยที่สั่ง X-ray<span className={unitText}>(ราย)</span>
            </th>
            <th scope="col" className={head}>
              เฉลี่ย<span className={unitText}>(นาที)</span>
            </th>
            <th scope="col" className={head}>
              เกิน 60 นาที
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-brand-100">
          {rows.map(({ label, c, total, match = false }) => (
            <tr key={label} className={total ? "border-t-2 border-brand-200 bg-brand-50 font-semibold" : match ? MATCH_ROW : undefined}>
              <th scope="row" className={`px-1.5 py-2 text-left ${total ? "font-bold" : "font-medium"}`}>
                <RowLabel label={label} match={match} />
              </th>
              <td className={numCell}>{fmtNum(c.xrayVisits)}</td>
              <td className={numCell}>
                <Minutes s={c.xray} strong={total} />
              </td>
              <td className={numCell}>{share(c.xray, "over60Pct")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Row of the table that holds the filter's group: the LX groups (a lab order is one way in); none for the others. */
const MATCH: Partial<Record<StepsGroupKey, LabTatRowKey>> = { apptLx: "appt", walkInLx: "walkIn" };

const groupLabel = (g: StepsGroupKey): string => STEPS_GROUPS.find((x) => x.key === g)?.label ?? g;

/** What the group of the filter means for this card (rows are never filtered). */
function groupNote(group: StepsGroupKey): string | null {
  if (group === "all") return null;
  const row = MATCH[group];
  if (row) {
    const rowLabel = LAB_TAT_ROWS.find((r) => r.key === row)?.label ?? row;
    return `กลุ่มที่เลือก “${groupLabel(group)}” อยู่ในแถว “${rowLabel}” (เน้นไว้) ตารางแลปนับเฉพาะ visit ที่มีแลป ส่วน X-ray นับในตาราง X-ray`;
  }
  return `กลุ่มที่เลือก “${groupLabel(group)}” คือผู้ป่วยที่ไม่มีแลป X-ray หรือตรวจพิเศษ จึงไม่อยู่ในตารางนี้`;
}

/**
 * "เวลาแลป": lab turnaround (order -> receipt -> result) and X-ray request -> accepted for the
 * selected period, whole hospital. Follows the shift of the filter card (ทั้งวัน / เช้า / บ่าย); the
 * patient group of the filter only highlights its row (นัด / มาเอง), the rows are not filtered.
 */
export function HistoryLabTat({
  data,
  daysWithData,
  filter,
  periodLabel: rangeLabel,
}: {
  data: LabTat;
  daysWithData: number;
  filter: Pick<HistoryStepsFilter, "shift" | "group">;
  periodLabel: string;
}) {
  const period = filter.shift;
  const match = MATCH[filter.group] ?? null;
  const note = groupNote(filter.group);
  const table = data.periods[period];
  const daysNote = labTatDaysNote(daysWithData, data.daysWithLab);
  const cells = [...LAB_TAT_ROWS.map((r) => table.rows[r.key]), table.total];
  const anySuppressed = cells.some((c) => [c.collect, c.process, c.total, c.xray].some((s) => s.suppressed));
  const periodLabel = PROVINCIAL_PERIODS.find((p) => p.key === period)?.label ?? "";
  const rows = [
    ...LAB_TAT_ROWS.map((r) => ({ label: r.label, c: table.rows[r.key], match: r.key === match })),
    { label: "รวม", c: table.total, total: true },
  ];

  return (
    <Card title="เวลาแลป">
      <p className="mb-1 text-sm text-slate-600">
        {rangeLabel} · <span className="font-medium text-slate-800">ช่วงที่มาลงทะเบียน {periodLabel}</span> (ตามตัวกรอง)
        · แสดงทุกกลุ่มผู้ป่วย
      </p>
      <p className="mb-3 text-xs text-slate-700">
        เวลาเฉลี่ย (นาที) ตั้งแต่สั่งแลปของโรงพยาบาลจนได้ผล ต่อ visit ผู้ป่วยนอกทั้งโรงพยาบาล
        {note ? <span className="block">{note}</span> : null}
      </p>
      {data.daysWithLab === 0 ? (
        <p role="note" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ยังไม่คำนวณ: ช่วงนี้ยังไม่มีวันที่คำนวณเวลาแลป (มีข้อมูล {fmtNum(daysWithData)} วัน)
        </p>
      ) : (
        <>
          {/* Wide screens: table. display:none removes the other layout from assistive technology. */}
          <div className="hidden lg:block">
            <table className="w-full table-fixed border-collapse text-sm">
              <caption className="sr-only">เวลาแลปเฉลี่ย ช่วง{periodLabel} (นาที)</caption>
              <colgroup>
                <col className="w-[16%]" />
                <col className="w-[16%]" />
                <col className="w-[15%]" />
                <col className="w-[15%]" />
                <col className="w-[16%]" />
                <col className="w-[11%]" />
                <col className="w-[11%]" />
              </colgroup>
              <thead>
                <tr className="border-b-2 border-brand-200 text-slate-700">
                  <th scope="col" className="px-1.5 py-2 text-left align-bottom font-semibold">
                    กลุ่ม
                  </th>
                  <th scope="col" className={head}>
                    ผู้ป่วยที่มีแลป<span className={unitText}>(ราย)</span>
                  </th>
                  {LAB_TAT_SEGMENTS.map((seg) => (
                    <th key={seg.key} scope="col" className={`${head} ${seg.key === "total" ? "font-bold" : ""}`}>
                      {seg.label}
                      <span className={unitText}>({seg.detail}, นาที)</span>
                    </th>
                  ))}
                  <th scope="col" className={head}>
                    รวมเกิน 60 นาที
                  </th>
                  <th scope="col" className={head}>
                    รวมเกิน 120 นาที
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {LAB_TAT_ROWS.map((r) => (
                  <tr key={r.key} className={r.key === match ? MATCH_ROW : undefined}>
                    <th scope="row" className="px-1.5 py-2 text-left font-medium">
                      <RowLabel label={r.label} match={r.key === match} />
                    </th>
                    <LabRowCells c={table.rows[r.key]} />
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-brand-200 bg-brand-50 font-semibold">
                  <th scope="row" className="px-1.5 py-2 text-left font-bold">
                    รวม
                  </th>
                  <LabRowCells c={table.total} />
                </tr>
              </tfoot>
            </table>
          </div>
          {/* Phones and tablets: one card per group. */}
          <ul className="grid gap-3 sm:grid-cols-2 lg:hidden">
            {LAB_TAT_ROWS.map((r) => (
              <LabCard key={r.key} label={r.label} c={table.rows[r.key]} match={r.key === match} />
            ))}
            <LabCard label="รวม" c={table.total} total />
          </ul>
          <XrayBlock rows={rows} />
        </>
      )}
      {daysNote && data.daysWithLab > 0 ? (
        <p role="note" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {daysNote}
        </p>
      ) : null}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-700">
        {LAB_TAT_NOTES.map((n) => (
          <li key={n}>{n}</li>
        ))}
        {XRAY_TAT_NOTES.map((n) => (
          <li key={n}>{n}</li>
        ))}
        {anySuppressed ? <li>{SUPPRESSED_NOTE}</li> : null}
      </ul>
    </Card>
  );
}

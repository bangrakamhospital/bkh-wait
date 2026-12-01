import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { ORIGIN_LONG_WAIT_MINUTES, type OriginAverage, type OriginWaiting } from "@/lib/opd/origin-types";
import { fmtNum } from "../format";
import { hoursMinutesText } from "./history/historyFormat";
import type { Group, LiveTotals } from "./originFormat";

export const LONG_WAIT_HOURS = ORIGIN_LONG_WAIT_MINUTES / 60;

/** Group code of a combined row (one origin over several rooms): no room heading. */
export const COMBINED = "";

export type LiveRow = { key: string; label: string; totals: LiveTotals; approx: boolean };

type Groups = Group<LiveRow>[];

const groupTitle = (g: Groups[number]): string =>
  g.clinicCode === COMBINED ? g.clinicName : `ห้องตรวจ: ${g.clinicName}`;

const stick = "sticky left-0 z-10";
const th = "px-2 py-2 align-bottom font-semibold";
const num = "px-2 py-2 text-right text-sm tabular-nums align-top";

// --- values, shared by the table and the cards (`unit`: cards show it next to the number) ---

function Over({ count }: { count: number }) {
  if (count <= 0) return <>0</>;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-red-100 px-1.5 py-0.5 font-semibold text-red-900">
      <AlertTriangle size={14} aria-hidden />
      เกิน {fmtNum(count)}
    </span>
  );
}

function Longest({ minutes, unit = false }: { minutes: number | null; unit?: boolean }) {
  if (minutes === null) return <>-</>;
  const long = hoursMinutesText(Math.round(minutes));
  return (
    <>
      {fmtNum(Math.round(minutes))}
      {unit ? " นาที" : null}
      {long ? <span className="block whitespace-nowrap text-xs text-slate-600">{long}</span> : null}
    </>
  );
}

function Average({ a, approx, unit = false }: { a: OriginAverage; approx: boolean; unit?: boolean }) {
  if (a.avgMinutes === null || a.n === 0) return <>-</>;
  return (
    <>
      {approx ? <span className="text-xs text-slate-600">ประมาณ </span> : null}
      {fmtNum(Math.round(a.avgMinutes))}
      {unit ? " นาที" : null}
      <span className="block whitespace-nowrap text-xs text-slate-600">จาก {fmtNum(a.n)} คน</span>
    </>
  );
}

/** Table on wide screens, cards below; display:none removes the other layout from assistive technology. */
export function OpdOriginsTable({ caption, groups }: { caption: string; groups: Groups }) {
  return (
    <>
      <WideTable caption={caption} groups={groups} />
      <div className="space-y-3 lg:hidden">
        {groups.map((g) => (
          <div key={g.clinicCode} className="space-y-2">
            <h3 className="text-base font-semibold">{groupTitle(g)}</h3>
            <ul className="grid gap-3 sm:grid-cols-2">
              {g.items.map((r) => (
                <OriginCard key={r.key} row={r} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </>
  );
}

// --- cards ---

function CardLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <dt>{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  );
}

function WaitCardPart({ title, from, w }: { title: string; from: string; w: OriginWaiting }) {
  return (
    <div className="rounded-md bg-brand-50 px-2 py-1.5">
      <p className="font-semibold">
        {title} <span className="text-xs font-normal text-slate-600">({from})</span>
      </p>
      <dl>
        <CardLine label="จำนวน">{fmtNum(w.count)} คน</CardLine>
        <CardLine label={`รอเกิน ${LONG_WAIT_HOURS} ชม.`}>
          <Over count={w.over180} /> คน
        </CardLine>
        <CardLine label="นานสุด">
          <Longest minutes={w.longestMinutes} unit />
        </CardLine>
      </dl>
    </div>
  );
}

function OriginCard({ row: { label, totals: t, approx } }: { row: LiveRow }) {
  return (
    <li className="space-y-2 rounded-md border border-brand-100 p-3 text-sm">
      <h4 className="text-base font-semibold">{label}</h4>
      <WaitCardPart title="รอซักประวัติ" from="นับจากลงทะเบียน" w={t.waitingScreen} />
      <WaitCardPart title="รอพบแพทย์" from="นับจากซักประวัติ" w={t.waitingDoctor} />
      <dl className="divide-y divide-brand-100">
        <CardLine label="พบแพทย์แล้ว">{fmtNum(t.seen)} คน</CardLine>
        <CardLine label="ลงทะเบียน → ซักประวัติ เฉลี่ย">
          <Average a={t.regToScreen} approx={approx} unit />
        </CardLine>
        <CardLine label="ซักประวัติ → พบแพทย์ เฉลี่ย">
          <Average a={t.screenToDoctor} approx={approx} unit />
        </CardLine>
        <CardLine label="ออกจากคิวโดยไม่มีบันทึกพบแพทย์">{fmtNum(t.leftWithoutDoctor)} คน</CardLine>
        <CardLine label="นอกสถานที่">{fmtNum(t.offsite ?? 0)} คน</CardLine>
      </dl>
    </li>
  );
}

// --- table ---

function Unit({ children }: { children: ReactNode }) {
  return <span className="block text-xs font-normal text-slate-600">{children}</span>;
}

function WaitCells({ w }: { w: OriginWaiting }) {
  return (
    <>
      <td className={num}>{fmtNum(w.count)}</td>
      <td className={num}>
        <Over count={w.over180} />
      </td>
      <td className={num}>
        <Longest minutes={w.longestMinutes} />
      </td>
    </>
  );
}

/** Scrolls inside its own container when needed, first column sticky. */
function WideTable({ caption, groups }: { caption: string; groups: Groups }) {
  return (
    <div className="hidden max-w-full overflow-x-auto rounded-md border border-brand-100 lg:block">
      <table className="w-full min-w-[72rem] border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-brand-50 text-slate-800">
          <tr className="border-b border-brand-100">
            <th scope="col" rowSpan={2} className={`${th} ${stick} bg-brand-50 text-left`}>
              แผนกต้นทาง
            </th>
            <th scope="colgroup" colSpan={3} className={`${th} border-l border-brand-100 text-center`}>
              รอซักประวัติ
              <Unit>(นับจากลงทะเบียน)</Unit>
            </th>
            <th scope="colgroup" colSpan={3} className={`${th} border-l border-brand-100 text-center`}>
              รอพบแพทย์
              <Unit>(นับจากซักประวัติ)</Unit>
            </th>
            <th scope="col" rowSpan={2} className={`${th} border-l border-brand-100 text-right`}>
              พบแพทย์แล้ว
              <Unit>(คน)</Unit>
            </th>
            <th scope="col" rowSpan={2} className={`${th} border-l border-brand-100 text-right`}>
              ลงทะเบียน → <span className="inline-block">ซักประวัติ</span> เฉลี่ย
              <Unit>(นาที)</Unit>
            </th>
            <th scope="col" rowSpan={2} className={`${th} text-right`}>
              ซักประวัติ → <span className="inline-block">พบแพทย์</span> เฉลี่ย
              <Unit>(นาที)</Unit>
            </th>
            <th scope="col" rowSpan={2} className={`${th} text-right`}>
              <span className="inline-block">ออกจากคิวโดย</span>
              <span className="inline-block">ไม่มีบันทึกพบแพทย์</span>
              <Unit>(คน)</Unit>
            </th>
            <th scope="col" rowSpan={2} className={`${th} text-right`}>
              <span className="whitespace-nowrap">นอกสถานที่</span>
              <Unit>(คน)</Unit>
            </th>
          </tr>
          <tr className="border-b-2 border-brand-200">
            {[0, 1].map((g) => (
              <ThreeHeads key={g} />
            ))}
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.clinicCode} className="divide-y divide-brand-100">
            <tr>
              <th scope="rowgroup" colSpan={12} className="bg-brand-50 px-2 py-2 text-left font-semibold">
                {groupTitle(g)}
              </th>
            </tr>
            {g.items.map((r) => (
              <tr key={r.key}>
                <th scope="row" className={`${stick} bg-surface px-2 py-2 text-left align-top font-medium`}>
                  {r.label}
                </th>
                <WaitCells w={r.totals.waitingScreen} />
                <WaitCells w={r.totals.waitingDoctor} />
                <td className={num}>{fmtNum(r.totals.seen)}</td>
                <td className={num}>
                  <Average a={r.totals.regToScreen} approx={r.approx} />
                </td>
                <td className={num}>
                  <Average a={r.totals.screenToDoctor} approx={r.approx} />
                </td>
                <td className={num}>{fmtNum(r.totals.leftWithoutDoctor)}</td>
                <td className={num}>{fmtNum(r.totals.offsite ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function ThreeHeads() {
  const h = `${th} text-right`;
  return (
    <>
      <th scope="col" className={`${h} border-l border-brand-100`}>
        จำนวน<Unit>(คน)</Unit>
      </th>
      <th scope="col" className={h}>
        เกิน {LONG_WAIT_HOURS} ชม.<Unit>(คน)</Unit>
      </th>
      <th scope="col" className={h}>
        <span className="whitespace-nowrap">นานสุด</span><Unit>(นาที)</Unit>
      </th>
    </>
  );
}

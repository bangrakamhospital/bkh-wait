import { PROVINCE_TARGET_MINUTES, type ProvinceMeasureKey, type ProvinceRow } from "@/lib/opd/province-types";
import { fmtNum } from "../../format";
import { SUPPRESSED_TEXT } from "../history/historyFormat";
import { fmtMin } from "./provinceFormat";

/**
 * "ระยะเวลารอคอยเฉลี่ยตั้งแต่ ลงทะเบียน จนถึง รับยา" as on the provincial
 * dashboard: per row (all rows, then each spclty / department) one bar of
 * the three waits of its ทั้งหมด line stacked (รอคัดกรอง, รอพบแพทย์, รอรับยา)
 * and a line at PROVINCE_TARGET_MINUTES. Only the published (suppression
 * applied) averages of the table are drawn; nothing new is shown. A
 * negative average draws no segment (its value is still written).
 */

const PARTS: readonly { key: Exclude<ProvinceMeasureKey, "total">; label: string; bar: string }[] = [
  { key: "screen", label: "รอคัดกรอง", bar: "bg-sky-500" },
  { key: "doctor", label: "รอพบแพทย์", bar: "bg-brand-500" },
  { key: "drug", label: "รอรับยา", bar: "bg-amber-500" },
];

/** Sum of the shown waits of a row (negative ones count 0), null when none is shown. */
function stackOf(row: ProvinceRow): number | null {
  const c = row.cells.total;
  const values = PARTS.map((p) => c.measures[p.key].avg).filter((v): v is number => v !== null);
  return values.length === 0 ? null : values.reduce((s, v) => s + Math.max(v, 0), 0);
}

function Bar({ row, scale }: { row: ProvinceRow; scale: number }) {
  const c = row.cells.total;
  const sum = stackOf(row);
  const text = PARTS.map((p) => {
    const m = c.measures[p.key];
    return `${p.label} ${m.suppressed ? SUPPRESSED_TEXT : m.avg === null ? "ไม่มีข้อมูล" : fmtMin(m.avg)}`;
  }).join(", ");
  return (
    <li className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_5.5rem] items-center gap-2 text-xs">
      <span className="truncate text-slate-700" title={row.name}>
        {row.name}
      </span>
      <div className="relative h-4 rounded-sm bg-slate-100" role="img" aria-label={`${row.name}: ${text}`} title={text}>
        <div className="flex h-full overflow-hidden rounded-sm">
          {PARTS.map((p) => {
            const v = c.measures[p.key].avg;
            if (v === null || v <= 0) return null;
            return <div key={p.key} className={p.bar} style={{ width: `${(v / scale) * 100}%` }} />;
          })}
        </div>
        <div
          aria-hidden
          className="absolute inset-y-[-2px] border-l-2 border-dashed border-red-500"
          style={{ left: `${(PROVINCE_TARGET_MINUTES / scale) * 100}%` }}
        />
      </div>
      <span className="text-right tabular-nums text-slate-700">
        {c.suppressed ? SUPPRESSED_TEXT : sum === null ? "-" : fmtMin(sum)}
      </span>
    </li>
  );
}

export function ProvinceChart({ total, rows, unit }: { total: ProvinceRow; rows: readonly ProvinceRow[]; unit: string }) {
  const all = [total, ...rows];
  const max = Math.max(PROVINCE_TARGET_MINUTES, ...all.map((r) => stackOf(r) ?? 0));
  // room above the target line and the longest bar, rounded up to 30 min
  const scale = Math.ceil((max * 1.1) / 30) * 30;
  return (
    <figure className="space-y-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">ระยะเวลารอคอยเฉลี่ยตั้งแต่ ลงทะเบียน จนถึง รับยา (แยกตาม{unit})</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
          {PARTS.map((p) => (
            <span key={p.key} className="inline-flex items-center gap-1">
              <span className={`inline-block h-2.5 w-2.5 rounded-sm ${p.bar}`} aria-hidden />
              {p.label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-3 border-l-2 border-dashed border-red-500" aria-hidden />
            เกณฑ์ {fmtNum(PROVINCE_TARGET_MINUTES)} นาที
          </span>
        </span>
      </figcaption>
      <ul className="space-y-1">
        {all.map((r) => (
          <Bar key={r.key} row={r} scale={scale} />
        ))}
      </ul>
      <p className="text-xs text-slate-500">
        ความยาวแท่ง = รอคัดกรอง + รอพบแพทย์ + รอรับยา (ค่าเฉลี่ยของกลุ่มทั้งหมด หน่วยนาที, สเกล 0 - {fmtNum(scale)} นาที)
        ตัวเลขด้านขวาคือผลรวมสามช่วง ซึ่งไม่เท่ากับ &quot;รวมทั้งหมด&quot; ในตาราง (ไม่นับเวลาซักประวัติและตรวจ)
      </p>
    </figure>
  );
}

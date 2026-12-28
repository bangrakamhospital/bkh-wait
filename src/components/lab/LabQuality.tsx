import Link from "next/link";
import { PencilLine } from "lucide-react";

import { EQA_STATUS_LABEL, EQA_TARGET_PCT, IQC_TARGET_PCT, SIGMA_GOOD, SIGMA_RATING_LABEL, type EqaStatus, type SigmaRating } from "@/lib/lab/quality";
import type { LabDashboard } from "@/lib/lab/types";
import type { Tone } from "../format";
import { fmtNum } from "../format";
import { fmtPeriodRange, fmtThaiDate, fmtThaiMonth } from "../opd/history/historyFormat";
import { Badge, Card, EmptyState, buttonClass } from "../ui";
import { KpiCard } from "./LabOverview";
import { LabQualityChart } from "./LabQualityChart";
import { numText, pctText } from "./labFormat";

const STATUS_TONE: Record<EqaStatus, Tone> = { pass: "green", warn: "amber", fail: "red" };
const RATING_TONE: Record<SigmaRating, Tone> = { world: "green", good: "brand", fair: "amber", poor: "red" };

const decText = (v: number | null, d = 2): string => (v === null ? "-" : fmtNum(Math.round(v * 10 ** d) / 10 ** d));
const targetTone = (v: number | null, target: number): Tone => (v === null ? "slate" : v >= target ? "green" : v >= target - 5 ? "amber" : "red");

/** Tab "คุณภาพ IQC/EQA" of /lab: what the lab keyed in at /lab/entry (db/027). */
export function LabQuality({ data, canEnter }: { data: LabDashboard; canEnter: boolean }) {
  const q = data.quality;
  const entryLink = canEnter ? (
    <Link href="/lab/entry" className={buttonClass}>
      <PencilLine size={14} aria-hidden /> กรอกข้อมูล IQC/EQA
    </Link>
  ) : null;

  if (!q || !q.available) {
    return <EmptyState message="ยังไม่ได้ติดตั้งส่วนคุณภาพห้องปฏิบัติการ (db/027)" />;
  }
  const span = fmtPeriodRange(q.from, q.to);

  if (!q.hasData) {
    return (
      <Card>
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <EmptyState message={`ยังไม่มีข้อมูล IQC/EQA ในช่วง ${span}`} />
          <p className="text-xs text-slate-500">ข้อมูลส่วนนี้ไม่มีใน HOSxP ห้องปฏิบัติการเป็นผู้กรอก (ต้องเข้าสู่ระบบและได้รับสิทธิ์กรอกข้อมูล Lab)</p>
          {entryLink}
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-600">
          ช่วงข้อมูล {span} · IQC สรุปรายเดือน (เดือนที่คาบเกี่ยวช่วงที่เลือก) · EQA ตามวันที่ของรอบ · ข้อมูลกรอกโดยห้องปฏิบัติการ ไม่ได้มาจาก HOSxP
        </p>
        {entryLink}
      </div>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="ตัวชี้วัดคุณภาพ">
        <KpiCard
          label="IQC run ที่ยอมรับ"
          definition={`1 − (run ที่ reject ÷ run ทั้งหมด) · เป้าหมาย ≥ ${IQC_TARGET_PCT}%`}
          value={pctText(q.iqcPct)}
          tone={targetTone(q.iqcPct, IQC_TARGET_PCT)}
          fy={`${numText(q.runs)} run · reject ${numText(q.rejected)} run`}
        />
        <KpiCard
          label="EQA analyte ที่ยอมรับได้"
          definition={`analyte ที่ผลยอมรับได้ ÷ analyte ทั้งหมดของทุกรอบ · เป้าหมาย ≥ ${EQA_TARGET_PCT}%`}
          value={pctText(q.eqaPct)}
          tone={targetTone(q.eqaPct, EQA_TARGET_PCT)}
          fy={`${numText(q.acceptable)} / ${numText(q.analytes)} analyte`}
        />
        <KpiCard
          label={`รายการตรวจ Sigma ≥ ${SIGMA_GOOD}`}
          definition="Sigma = (TEa − |Bias|) ÷ CV ของรายการที่มีข้อมูล IQC"
          value={q.sigmaTotal ? `${fmtNum(q.sigmaGood)}/${fmtNum(q.sigmaTotal)}` : "-"}
          unit="รายการ"
          tone={q.sigmaTotal && q.sigmaGood === q.sigmaTotal ? "green" : "amber"}
          fy={q.sigmaTotal ? `${pctText(Math.round((q.sigmaGood / q.sigmaTotal) * 1000) / 10)} ของรายการที่คำนวณได้` : "ยังไม่มีข้อมูล IQC"}
        />
        <KpiCard
          label="รอบ EQA ที่ไม่ผ่าน"
          definition="รอบที่ % analyte ยอมรับได้ต่ำกว่าเกณฑ์เฝ้าระวังของโปรแกรม (ค่าเริ่มต้น 80%)"
          value={numText(q.roundsFailed)}
          unit="รอบ"
          tone={q.roundsFailed > 0 ? "red" : "green"}
          fy={`จากทั้งหมด ${numText(q.roundsTotal)} รอบ`}
        />
      </section>

      <Card title="Six Sigma ต่อรายการตรวจ (IQC)">
        <p className="mb-2 text-xs text-slate-500">
          CV % = Observed SD ÷ Observed mean × 100 (เฉลี่ยทุกระดับ QC × เดือน) · Bias % = ค่าที่กรอก หรือ (Observed mean − Target mean) ÷ Target mean × 100
          ใช้ค่าเฉลี่ยของ |Bias| · Sigma = (TEa − |Bias|) ÷ CV · ระดับ: ≥ 6 World class, ≥ 4 ดี, ≥ 3 พอใช้, &lt; 3 ต้องปรับปรุง
        </p>
        {q.sigma.length === 0 ? (
          <EmptyState message="ยังไม่มีข้อมูล IQC ในช่วงนี้" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-xs">
              <thead className="text-slate-600">
                <tr className="border-b border-brand-100">
                  <th scope="col" className="py-1 pr-3 text-left font-medium">รายการตรวจ</th>
                  <th scope="col" className="py-1 pr-3 text-left font-medium">งาน</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">TEa %</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">|Bias| %</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">CV %</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">Sigma</th>
                  <th scope="col" className="py-1 pr-3 text-left font-medium">ระดับ</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">run (reject)</th>
                  <th scope="col" className="py-1 pr-3 text-left font-medium">Westgard rule ที่แนะนำ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {q.sigma.map((r) => (
                  <tr key={r.testId}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">
                      {r.name}
                      {r.unit ? <span className="ml-1 text-slate-500">({r.unit})</span> : null}
                    </th>
                    <td className="py-1 pr-3">{r.section || "-"}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{decText(r.teaPct, 1)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{decText(r.bias)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{decText(r.cv)}</td>
                    <td className="py-1 pr-3 text-right font-semibold tabular-nums">{decText(r.sigma, 1)}</td>
                    <td className="py-1 pr-3">{r.rating ? <Badge tone={RATING_TONE[r.rating]}>{SIGMA_RATING_LABEL[r.rating]}</Badge> : "-"}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">
                      {numText(r.runs)} ({numText(r.rejected)})
                    </td>
                    <td className="py-1 pr-3">{r.rule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="EQA แยกตามโปรแกรม">
        <p className="mb-2 text-xs text-slate-500">
          % ยอมรับได้ = analyte ที่ยอมรับได้ ÷ analyte ทั้งหมดของรอบในช่วงนี้ · สถานะ: ≥ เกณฑ์ผ่านของโปรแกรม (ค่าเริ่มต้น 95%) ผ่าน, ≥ เกณฑ์เฝ้าระวัง (80%)
          เฝ้าระวัง, ต่ำกว่านั้นไม่ผ่าน
        </p>
        {q.programs.length === 0 ? (
          <EmptyState message="ยังไม่มีรอบ EQA ในช่วงนี้" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-xs">
              <thead className="text-slate-600">
                <tr className="border-b border-brand-100">
                  <th scope="col" className="py-1 pr-3 text-left font-medium">โปรแกรม</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">รอบ (ช่วงนี้)</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">รอบ (ปีงบ {data.period.fyBE})</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">analyte ยอมรับได้</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">% ยอมรับได้</th>
                  <th scope="col" className="py-1 pr-3 text-left font-medium">สถานะ</th>
                  <th scope="col" className="py-1 pr-3 text-left font-medium">รอบล่าสุด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {q.programs.map((p) => (
                  <tr key={p.programId}>
                    <th scope="row" className="py-1 pr-3 text-left font-normal">
                      {p.name}
                      <span className="block text-slate-500">
                        เกณฑ์ {fmtNum(p.targetPct)}% / {fmtNum(p.warnPct)}%{p.failedRounds ? ` · ไม่ผ่าน ${fmtNum(p.failedRounds)} รอบ` : ""}
                      </span>
                    </th>
                    <td className="py-1 pr-3 text-right tabular-nums">{numText(p.rounds)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{numText(p.roundsFy)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">
                      {numText(p.acceptable)} / {numText(p.analytes)}
                    </td>
                    <td className="py-1 pr-3 text-right tabular-nums">{pctText(p.acceptablePct)}</td>
                    <td className="py-1 pr-3">{p.status ? <Badge tone={STATUS_TONE[p.status]}>{EQA_STATUS_LABEL[p.status]}</Badge> : "-"}</td>
                    <td className="py-1 pr-3">{p.lastLabel ? `${p.lastLabel} · ${p.lastDate ? fmtThaiDate(p.lastDate) : ""}` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={`แนวโน้มรายเดือน ปีงบ ${data.period.fyBE}`}>
        <LabQualityChart months={q.months} fyBE={data.period.fyBE} />
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-medium text-brand-700">ดูข้อมูลเป็นตาราง</summary>
          <table className="mt-2 w-full text-xs">
            <thead className="text-slate-600">
              <tr className="border-b border-brand-100">
                <th scope="col" className="py-1 pr-3 text-left font-medium">เดือน</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">run (reject)</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">% IQC ยอมรับ</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">analyte ยอมรับได้</th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">% EQA ยอมรับได้</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {q.months.map((m) => (
                <tr key={m.key}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">{fmtThaiMonth(m.key)}</th>
                  <td className="py-1 pr-3 text-right tabular-nums">
                    {m.runs ? `${numText(m.runs)} (${numText(m.rejected)})` : "-"}
                  </td>
                  <td className="py-1 pr-3 text-right tabular-nums">{pctText(m.iqcPct)}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{m.analytes ? `${numText(m.acceptable)} / ${numText(m.analytes)}` : "-"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{pctText(m.eqaPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </Card>
    </div>
  );
}

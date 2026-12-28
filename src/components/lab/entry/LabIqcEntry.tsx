"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Save, Trash2 } from "lucide-react";

import { biasPct, cvPct, parseIqcInput, type IqcRow, type QcLevel, type QcTest } from "@/lib/lab/quality";
import { fmtDateTime, fmtNum } from "../../format";
import { fmtThaiMonth } from "../../opd/history/historyFormat";
import { Card, EmptyState, ErrorState, LoadingState, buttonGhostClass, inputClass } from "../../ui";
import { apiJson, errText, numIn, numOut } from "./api";

type Draft = Record<(typeof FIELDS)[number]["key"] | "note", string>;

const FIELDS = [
  { key: "targetMean", label: "Target mean", w: "w-20" },
  { key: "targetSd", label: "Target SD", w: "w-16" },
  { key: "obsMean", label: "Obs. mean", w: "w-20" },
  { key: "obsSd", label: "Obs. SD", w: "w-16" },
  { key: "nRuns", label: "run", w: "w-14" },
  { key: "nRejected", label: "reject", w: "w-14" },
  { key: "biasPct", label: "Bias % (ถ้ามี)", w: "w-16" },
  { key: "v13s", label: "1-3s", w: "w-12" },
  { key: "v22s", label: "2-2s", w: "w-12" },
  { key: "vR4s", label: "R-4s", w: "w-12" },
  { key: "v41s", label: "4-1s", w: "w-12" },
  { key: "v10x", label: "10x", w: "w-12" },
] as const;

const cell = `${inputClass} px-1 text-right tabular-nums`;
const btn = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

function toDraft(r: IqcRow | undefined): Draft {
  const d = { note: r?.note ?? "" } as Draft;
  for (const f of FIELDS) d[f.key] = numIn(r ? (r[f.key] as number | null) : null);
  return d;
}

const dec = (v: number | null) => (v === null ? "-" : fmtNum(Math.round(v * 100) / 100));

function IqcRowEditor({
  test,
  level,
  month,
  row,
  onSaved,
  onDeleted,
}: {
  test: QcTest;
  level: QcLevel;
  month: string;
  row: IqcRow | undefined;
  onSaved: (r: IqcRow) => void;
  onDeleted: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(row));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const saved = useMemo(() => toDraft(row), [row]);
  const dirty = (Object.keys(draft) as (keyof Draft)[]).some((k) => draft[k] !== saved[k]);

  const om = Number(draft.obsMean);
  const cv = draft.obsMean && draft.obsSd ? cvPct(Number(draft.obsSd), om) : null;
  const bias = draft.obsMean && (draft.targetMean || draft.biasPct) ? biasPct(om, Number(draft.targetMean), draft.biasPct ? Number(draft.biasPct) : null) : null;

  async function save() {
    const body: Record<string, unknown> = { testId: test.id, level, month, note: draft.note };
    for (const f of FIELDS) body[f.key] = numOut(draft[f.key]);
    const check = parseIqcInput(body);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { row: r } = await apiJson<{ row: IqcRow }>("/api/lab/quality/iqc", { method: "PUT", body });
      onSaved(r);
      setDraft(toDraft(r));
    } catch (e) {
      setError(errText(e, "บันทึกไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await apiJson(`/api/lab/quality/iqc?test=${test.id}&level=${level}&month=${month}`, { method: "DELETE" });
      onDeleted();
      setDraft(toDraft(undefined));
      setConfirmDelete(false);
    } catch (e) {
      setError(errText(e, "ลบไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr className={`align-top ${dirty ? "bg-amber-500/10" : ""}`}>
      <th scope="row" className="whitespace-nowrap px-1 py-1 text-left font-normal">
        <span className="font-medium">{test.name}</span> <span className="text-slate-500">L{level}</span>
        {test.unit ? <span className="block text-slate-500">{test.unit}</span> : null}
      </th>
      {FIELDS.map((f) => (
        <td key={f.key} className="px-0.5 py-1">
          <input
            inputMode="decimal"
            aria-label={`${test.name} ระดับ ${level} ${f.label}`}
            value={draft[f.key]}
            onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
            className={`${cell} ${f.w}`}
          />
        </td>
      ))}
      <td className="px-1 py-1 text-right tabular-nums">{dec(cv)}</td>
      <td className="px-1 py-1 text-right tabular-nums">{dec(bias)}</td>
      <td className="px-0.5 py-1">
        <input
          aria-label={`${test.name} ระดับ ${level} หมายเหตุ`}
          value={draft.note}
          maxLength={500}
          onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
          className={`${inputClass} w-32 px-1`}
        />
      </td>
      <td className="whitespace-nowrap px-1 py-1">
        <div className="flex items-center gap-1">
          <button type="button" disabled={busy || !dirty} onClick={() => void save()} className={`${btn} bg-brand-600 text-white hover:bg-brand-700`}>
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />} บันทึก
          </button>
          {row && !confirmDelete ? (
            <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)} className={`${btn} border border-slate-300 text-red-700 hover:bg-red-50`} aria-label={`ลบ ${test.name} ระดับ ${level}`}>
              <Trash2 size={14} aria-hidden />
            </button>
          ) : null}
          {confirmDelete ? (
            <>
              <button type="button" disabled={busy} onClick={() => void remove()} className={`${btn} bg-red-600 text-white hover:bg-red-700`}>
                ยืนยันลบ
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)} className={`${btn} border border-slate-300`}>
                ยกเลิก
              </button>
            </>
          ) : null}
        </div>
        {row ? (
          <p className="mt-0.5 text-slate-500">
            {row.enteredByName || "-"} · {fmtDateTime(row.updatedAt)}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-0.5 max-w-56 whitespace-normal text-red-700">
            {error}
          </p>
        ) : null}
      </td>
    </tr>
  );
}

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; tests: QcTest[]; rows: IqcRow[] };

/** IQC monthly grid: rows = active test x level, one save per row. */
export function LabIqcEntry({ defaultMonth }: { defaultMonth: string }) {
  const [month, setMonth] = useState(defaultMonth);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [showL3, setShowL3] = useState(false);

  const load = useCallback(async (m: string) => {
    setState({ kind: "loading" });
    try {
      const body = await apiJson<{ tests: QcTest[]; rows: IqcRow[] }>(`/api/lab/quality/iqc?month=${encodeURIComponent(m)}`);
      setState({ kind: "ready", tests: body.tests, rows: body.rows });
    } catch (e) {
      setState({ kind: "error", message: errText(e, "โหลดข้อมูลไม่สำเร็จ") });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (alive) await load(month);
    })();
    return () => {
      alive = false;
    };
  }, [load, month]);

  const rowMap = useMemo(() => {
    const m = new Map<string, IqcRow>();
    if (state.kind === "ready") for (const r of state.rows) m.set(`${r.testId}:${r.level}`, r);
    return m;
  }, [state]);

  const setRow = (testId: number, level: number, r: IqcRow | null) =>
    setState((s) => {
      if (s.kind !== "ready") return s;
      const rows = s.rows.filter((x) => !(x.testId === testId && x.level === level));
      return { ...s, rows: r ? [...rows, r] : rows };
    });

  const lines: { test: QcTest; level: QcLevel }[] = [];
  if (state.kind === "ready") {
    for (const t of state.tests) {
      const hasRow = [1, 2, 3].some((l) => rowMap.has(`${t.id}:${l}`));
      if (!t.active && !hasRow) continue;
      for (const level of [1, 2, 3] as const) {
        if (level === 3 && !showL3 && !rowMap.has(`${t.id}:3`)) continue;
        lines.push({ test: t, level });
      }
    }
  }

  return (
    <Card title={`IQC รายเดือน · ${fmtThaiMonth(month)}`}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">เดือน</span>
            <input type="month" value={month} min="2020-01" max="2100-12" onChange={(e) => e.target.value && setMonth(e.target.value)} className={`${inputClass} w-40`} />
          </label>
          <label className="inline-flex items-center gap-1 text-xs">
            <input type="checkbox" checked={showL3} onChange={(e) => setShowL3(e.target.checked)} /> แสดง QC ระดับ 3
          </label>
          <button type="button" className={buttonGhostClass} onClick={() => void load(month)}>
            โหลดใหม่
          </button>
        </div>
        <p className="text-xs text-slate-500">
          กรอกค่าสรุปของเดือนต่อรายการตรวจ × ระดับ QC แล้วกด “บันทึก” ทีละแถว (แถวที่ยังไม่บันทึกเป็นสีเหลือง) · ต้องมี Target mean, Obs. mean, Obs. SD (&gt; 0), run และ
          reject (ไม่เกิน run) · Bias % ว่างไว้ได้ ระบบคำนวณจาก (Obs. mean − Target mean) ÷ Target mean × 100 · ช่อง Westgard (1-3s ...) ใส่จำนวนครั้งที่พบ ไม่บังคับ
        </p>
        {state.kind === "loading" ? <LoadingState /> : null}
        {state.kind === "error" ? <ErrorState message={state.message} /> : null}
        {state.kind === "ready" && lines.length === 0 ? <EmptyState message="ยังไม่มีรายการตรวจที่ใช้งาน เพิ่มได้ที่เมนู “รายการตรวจ / โปรแกรม”" /> : null}
        {state.kind === "ready" && lines.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px] text-xs">
              <thead className="bg-brand-50 text-brand-900">
                <tr>
                  <th scope="col" className="px-1 py-2 text-left font-semibold">รายการ / ระดับ</th>
                  {FIELDS.map((f) => (
                    <th key={f.key} scope="col" className="px-0.5 py-2 text-right font-semibold">
                      {f.label}
                    </th>
                  ))}
                  <th scope="col" className="px-1 py-2 text-right font-semibold">CV %</th>
                  <th scope="col" className="px-1 py-2 text-right font-semibold">Bias %</th>
                  <th scope="col" className="px-1 py-2 text-left font-semibold">หมายเหตุ</th>
                  <th scope="col" className="px-1 py-2 text-left font-semibold">บันทึก</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {lines.map(({ test, level }) => (
                  <IqcRowEditor
                    key={`${month}:${test.id}:${level}`}
                    test={test}
                    level={level}
                    month={month}
                    row={rowMap.get(`${test.id}:${level}`)}
                    onSaved={(r) => setRow(test.id, level, r)}
                    onDeleted={() => setRow(test.id, level, null)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

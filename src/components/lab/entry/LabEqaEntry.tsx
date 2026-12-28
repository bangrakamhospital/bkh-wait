"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Pencil, Plus, Save, Trash2, X } from "lucide-react";

import { EQA_STATUS_LABEL, parseEqaInput, type EqaProgram, type EqaRound, type EqaStatus } from "@/lib/lab/quality";
import type { Tone } from "../../format";
import { fmtDateTime, fmtNum } from "../../format";
import { fmtThaiDate } from "../../opd/history/historyFormat";
import { Badge, Card, EmptyState, ErrorState, LoadingState, buttonClass, buttonGhostClass, inputClass } from "../../ui";
import { apiJson, errText, numIn, numOut } from "./api";

const STATUS_TONE: Record<EqaStatus, Tone> = { pass: "green", warn: "amber", fail: "red" };
const labelCls = "flex flex-col gap-1";
const labelText = "text-xs font-medium text-slate-600";
const btn = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

interface Form {
  id: number | null;
  programId: string;
  provider: string;
  roundLabel: string;
  roundDate: string;
  nAnalytes: string;
  nAcceptable: string;
  score: string;
  remark: string;
}

const blank = (today: string, programs: EqaProgram[]): Form => {
  const p = programs.find((x) => x.active);
  return { id: null, programId: p ? String(p.id) : "", provider: p?.provider ?? "", roundLabel: "", roundDate: today, nAnalytes: "", nAcceptable: "", score: "", remark: "" };
};

const fromRound = (r: EqaRound): Form => ({
  id: r.id,
  programId: String(r.programId),
  provider: r.provider,
  roundLabel: r.roundLabel,
  roundDate: r.roundDate,
  nAnalytes: numIn(r.nAnalytes),
  nAcceptable: numIn(r.nAcceptable),
  score: r.score,
  remark: r.remark,
});

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; programs: EqaProgram[]; rounds: EqaRound[] };

/** EQA rounds of a fiscal year: list + add / edit form. */
export function LabEqaEntry({ defaultFy, today }: { defaultFy: number; today: string }) {
  const [fy, setFy] = useState(defaultFy);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);

  const load = useCallback(async (y: number) => {
    setState({ kind: "loading" });
    try {
      const body = await apiJson<{ programs: EqaProgram[]; rounds: EqaRound[] }>(`/api/lab/quality/eqa?fy=${y}`);
      setState({ kind: "ready", ...body });
    } catch (e) {
      setState({ kind: "error", message: errText(e, "โหลดข้อมูลไม่สำเร็จ") });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (alive) await load(fy);
    })();
    return () => {
      alive = false;
    };
  }, [load, fy]);

  const programs = state.kind === "ready" ? state.programs : [];

  async function save() {
    if (!form) return;
    const body: Record<string, unknown> = {
      programId: numOut(form.programId),
      provider: form.provider,
      roundLabel: form.roundLabel,
      roundDate: form.roundDate,
      nAnalytes: numOut(form.nAnalytes),
      nAcceptable: numOut(form.nAcceptable),
      score: form.score,
      remark: form.remark,
    };
    const check = parseEqaInput(body);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (form.id === null) await apiJson("/api/lab/quality/eqa", { method: "POST", body });
      else await apiJson("/api/lab/quality/eqa", { method: "PUT", body: { ...body, id: form.id } });
      setForm(null);
      await load(fy);
    } catch (e) {
      setError(errText(e, "บันทึกไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    setBusy(true);
    setError(null);
    try {
      await apiJson(`/api/lab/quality/eqa?id=${id}`, { method: "DELETE" });
      setConfirmId(null);
      await load(fy);
    } catch (e) {
      setError(errText(e, "ลบไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [k]: e.target.value } : f));
  const fys = [defaultFy, defaultFy - 1, defaultFy - 2, defaultFy - 3];

  return (
    <div className="space-y-4">
      {form ? (
        <Card title={form.id === null ? "เพิ่มรอบ EQA" : "แก้ไขรอบ EQA"}>
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className={labelCls}>
                <span className={labelText}>โปรแกรม</span>
                <select
                  value={form.programId}
                  onChange={(e) => {
                    const p = programs.find((x) => String(x.id) === e.target.value);
                    setForm((f) => (f ? { ...f, programId: e.target.value, provider: f.provider || p?.provider || "" } : f));
                  }}
                  className={inputClass}
                >
                  <option value="">เลือกโปรแกรม</option>
                  {programs
                    .filter((p) => p.active || String(p.id) === form.programId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className={labelCls}>
                <span className={labelText}>ผู้จัด (provider)</span>
                <input value={form.provider} maxLength={100} onChange={set("provider")} className={inputClass} />
              </label>
              <label className={labelCls}>
                <span className={labelText}>ชื่อรอบ</span>
                <input value={form.roundLabel} maxLength={40} placeholder="เช่น รอบที่ 1/2570" onChange={set("roundLabel")} className={inputClass} />
              </label>
              <label className={labelCls}>
                <span className={labelText}>วันที่ของรอบ (วันที่ได้รับผลประเมิน)</span>
                <input type="date" value={form.roundDate} onChange={set("roundDate")} className={inputClass} />
              </label>
              <label className={labelCls}>
                <span className={labelText}>จำนวน analyte ทั้งหมด</span>
                <input inputMode="numeric" value={form.nAnalytes} onChange={set("nAnalytes")} className={inputClass} />
              </label>
              <label className={labelCls}>
                <span className={labelText}>analyte ที่ยอมรับได้</span>
                <input inputMode="numeric" value={form.nAcceptable} onChange={set("nAcceptable")} className={inputClass} />
              </label>
              <label className={labelCls}>
                <span className={labelText}>คะแนน (ถ้ามี)</span>
                <input value={form.score} maxLength={60} placeholder="เช่น SDI, % score" onChange={set("score")} className={inputClass} />
              </label>
              <label className={labelCls}>
                <span className={labelText}>หมายเหตุ / การแก้ไข</span>
                <input value={form.remark} maxLength={500} onChange={set("remark")} className={inputClass} />
              </label>
            </div>
            {error ? (
              <p role="alert" className="text-xs text-red-700">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => void save()} className={buttonClass}>
                {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />} บันทึก
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setForm(null);
                  setError(null);
                }}
                className={buttonGhostClass}
              >
                <X size={14} aria-hidden /> ยกเลิก
              </button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card
        title={`รอบ EQA ปีงบประมาณ ${fy}`}
        action={
          !form && state.kind === "ready" ? (
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setError(null);
                setForm(blank(today, programs));
              }}
            >
              <Plus size={14} aria-hidden /> เพิ่มรอบ
            </button>
          ) : null
        }
      >
        <div className="space-y-3">
          <label className="flex w-40 flex-col gap-1">
            <span className={labelText}>ปีงบประมาณ</span>
            <select value={fy} onChange={(e) => setFy(Number(e.target.value))} className={inputClass}>
              {fys.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          {!form && error ? (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          ) : null}
          {state.kind === "loading" ? <LoadingState /> : null}
          {state.kind === "error" ? <ErrorState message={state.message} /> : null}
          {state.kind === "ready" && state.rounds.length === 0 ? <EmptyState message="ยังไม่มีรอบ EQA ในปีงบประมาณนี้" /> : null}
          {state.kind === "ready" && state.rounds.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead className="bg-brand-50 text-brand-900">
                  <tr>
                    <th className="px-2 py-2 font-semibold">วันที่</th>
                    <th className="px-2 py-2 font-semibold">โปรแกรม / ผู้จัด</th>
                    <th className="px-2 py-2 font-semibold">รอบ</th>
                    <th className="px-2 py-2 text-right font-semibold">ยอมรับได้</th>
                    <th className="px-2 py-2 text-right font-semibold">%</th>
                    <th className="px-2 py-2 font-semibold">สถานะ</th>
                    <th className="px-2 py-2 font-semibold">คะแนน / หมายเหตุ</th>
                    <th className="px-2 py-2 font-semibold">บันทึกโดย</th>
                    <th className="px-2 py-2 font-semibold">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {state.rounds.map((r) => (
                    <tr key={r.id} className="align-top">
                      <td className="whitespace-nowrap px-2 py-2">{fmtThaiDate(r.roundDate)}</td>
                      <td className="px-2 py-2">
                        {r.programName}
                        {r.provider ? <span className="block text-slate-500">{r.provider}</span> : null}
                      </td>
                      <td className="px-2 py-2">{r.roundLabel}</td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {fmtNum(r.nAcceptable)} / {fmtNum(r.nAnalytes)}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.acceptablePct === null ? "-" : `${fmtNum(r.acceptablePct)}%`}</td>
                      <td className="px-2 py-2">{r.status ? <Badge tone={STATUS_TONE[r.status]}>{EQA_STATUS_LABEL[r.status]}</Badge> : "-"}</td>
                      <td className="px-2 py-2">
                        {r.score || "-"}
                        {r.remark ? <span className="block text-slate-500">{r.remark}</span> : null}
                      </td>
                      <td className="px-2 py-2">
                        {r.enteredByName || "-"}
                        <span className="block text-slate-500">{fmtDateTime(r.updatedAt)}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {confirmId === r.id ? (
                          <div className="flex items-center gap-1">
                            <button type="button" disabled={busy} onClick={() => void remove(r.id)} className={`${btn} bg-red-600 text-white hover:bg-red-700`}>
                              ยืนยันลบ
                            </button>
                            <button type="button" disabled={busy} onClick={() => setConfirmId(null)} className={`${btn} border border-slate-300`}>
                              ยกเลิก
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setError(null);
                                setForm(fromRound(r));
                              }}
                              className={`${btn} border border-slate-300 hover:bg-brand-50`}
                            >
                              <Pencil size={14} aria-hidden /> แก้ไข
                            </button>
                            <button type="button" disabled={busy} onClick={() => setConfirmId(r.id)} className={`${btn} border border-slate-300 text-red-700 hover:bg-red-50`} aria-label={`ลบรอบ ${r.roundLabel}`}>
                              <Trash2 size={14} aria-hidden />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="text-xs text-slate-500">
            สถานะคำนวณจาก % analyte ที่ยอมรับได้เทียบเกณฑ์ของโปรแกรม (ผ่าน ≥ เกณฑ์ผ่าน, เฝ้าระวัง ≥ เกณฑ์เฝ้าระวัง, ต่ำกว่านั้นไม่ผ่าน) แก้เกณฑ์ได้ที่เมนู “รายการตรวจ / โปรแกรม”
          </p>
        </div>
      </Card>
    </div>
  );
}

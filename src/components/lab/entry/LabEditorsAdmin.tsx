"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, UserMinus, UserPlus } from "lucide-react";

import type { LabEditor } from "@/lib/lab/quality";
import { fmtDateTime } from "../../format";
import { Card, EmptyState, ErrorState, LoadingState, buttonClass, inputClass } from "../../ui";
import { apiJson, errText } from "./api";

interface Grantable {
  principal: string;
  name: string;
  jobPosition: string;
}

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; editors: LabEditor[]; users: Grantable[] };

const btn = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

/** Admin: who may key in IQC / EQA (besides admins). */
export function LabEditorsAdmin() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [pick, setPick] = useState("");
  const [local, setLocal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const body = await apiJson<{ editors: LabEditor[]; users: Grantable[] }>("/api/lab/quality/editors");
      setState({ kind: "ready", ...body });
    } catch (e) {
      setState({ kind: "error", message: errText(e, "โหลดข้อมูลไม่สำเร็จ") });
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (alive) await load();
    })();
    return () => {
      alive = false;
    };
  }, [load]);

  async function grant(principal: string, name: string) {
    setBusy(true);
    setError(null);
    try {
      await apiJson("/api/lab/quality/editors", { method: "POST", body: { principal, name } });
      setPick("");
      setLocal("");
      await load();
    } catch (e) {
      setError(errText(e, "เพิ่มสิทธิ์ไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(principal: string) {
    setBusy(true);
    setError(null);
    try {
      await apiJson(`/api/lab/quality/editors?principal=${encodeURIComponent(principal)}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(errText(e, "ยกเลิกสิทธิ์ไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  }

  if (state.kind === "loading") return <LoadingState />;
  if (state.kind === "error") return <ErrorState message={state.message} />;
  const granted = new Set(state.editors.map((e) => e.principal));
  const candidates = state.users.filter((u) => !granted.has(u.principal));

  return (
    <Card title="สิทธิ์ผู้กรอกข้อมูล Lab">
      <div className="space-y-3">
        <p className="text-xs text-slate-600">
          ผู้ดูแลระบบกรอกข้อมูลได้เสมอ เจ้าหน้าที่ (Provider ID ที่อนุมัติแล้ว หรือบัญชีสำรอง WAIT_USERS) ต้องได้รับสิทธิ์ที่นี่ก่อน บุคคลภายนอก (รหัสเข้าใช้) กรอกไม่ได้ ·
          การเปลี่ยนแปลงมีผลทันทีในคำขอถัดไป และถูกบันทึกประวัติ
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">เจ้าหน้าที่ (Provider ID)</span>
            <select value={pick} onChange={(e) => setPick(e.target.value)} className={`${inputClass} w-72`}>
              <option value="">เลือกเจ้าหน้าที่</option>
              {candidates.map((u) => (
                <option key={u.principal} value={u.principal}>
                  {u.name}
                  {u.jobPosition ? ` · ${u.jobPosition}` : ""}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={busy || !pick}
            className={buttonClass}
            onClick={() => void grant(pick, candidates.find((u) => u.principal === pick)?.name ?? "")}
          >
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <UserPlus size={14} aria-hidden />} ให้สิทธิ์
          </button>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">หรือชื่อผู้ใช้บัญชีสำรอง (WAIT_USERS)</span>
            <input value={local} maxLength={32} onChange={(e) => setLocal(e.target.value.trim())} className={`${inputClass} w-48`} />
          </label>
          <button type="button" disabled={busy || !local} className={buttonClass} onClick={() => void grant(local, local)}>
            <UserPlus size={14} aria-hidden /> ให้สิทธิ์
          </button>
        </div>
        {error ? (
          <p role="alert" className="text-xs text-red-700">
            {error}
          </p>
        ) : null}
        {state.editors.length === 0 ? (
          <EmptyState message="ยังไม่มีเจ้าหน้าที่ที่ได้รับสิทธิ์ (มีเฉพาะผู้ดูแลระบบที่กรอกได้)" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-brand-50 text-brand-900">
                <tr>
                  <th className="px-2 py-2 font-semibold">ชื่อ</th>
                  <th className="px-2 py-2 font-semibold">ประเภทบัญชี</th>
                  <th className="px-2 py-2 font-semibold">ให้สิทธิ์โดย / เมื่อ</th>
                  <th className="px-2 py-2 font-semibold">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {state.editors.map((e) => (
                  <tr key={e.principal}>
                    <td className="px-2 py-2 font-medium">{e.name || e.principal}</td>
                    <td className="px-2 py-2">{e.principal.startsWith("sso:") ? "Provider ID" : "บัญชีสำรอง"}</td>
                    <td className="px-2 py-2">
                      {e.grantedByName || "-"} / {fmtDateTime(e.grantedAt)}
                    </td>
                    <td className="px-2 py-2">
                      <button type="button" disabled={busy} onClick={() => void revoke(e.principal)} className={`${btn} border border-slate-300 text-red-700 hover:bg-red-50`}>
                        <UserMinus size={14} aria-hidden /> ยกเลิกสิทธิ์
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}

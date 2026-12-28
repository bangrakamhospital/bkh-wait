"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Save, X } from "lucide-react";

import { parseProgramInput, parseTestInput, type EqaProgram, type Parsed, type QcTest } from "@/lib/lab/quality";
import { fmtDateTime } from "../../format";
import { Card, EmptyState, ErrorState, LoadingState, buttonClass, inputClass } from "../../ui";
import { apiJson, errText, numOut } from "./api";

const btn = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50";

interface Column {
  key: string;
  label: string;
  kind: "text" | "number" | "bool";
  w: string;
  max?: number;
}

type Draft = Record<string, string | boolean>;

/**
 * One editable master table (tests or programmes): every row is a small
 * form with its own save; "เพิ่ม" opens an empty row. No delete: masters are
 * referenced by the entered data, so a row is switched off (ใช้งาน).
 */
function MasterTable<T extends { id: number; updatedAt: string }>({
  title,
  note,
  url,
  listKey,
  itemKey,
  columns,
  parse,
}: {
  title: string;
  note: string;
  url: string;
  listKey: string;
  itemKey: string;
  columns: Column[];
  parse: (body: Record<string, unknown>) => Parsed<unknown>;
}) {
  const [items, setItems] = useState<T[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const toDraft = useCallback(
    (t: T | null): Draft => {
      const d: Draft = {};
      for (const c of columns) {
        const v = t ? (t as unknown as Record<string, unknown>)[c.key] : undefined;
        d[c.key] = c.kind === "bool" ? (v === undefined ? true : Boolean(v)) : v === undefined || v === null ? "" : String(v);
      }
      return d;
    },
    [columns],
  );

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const body = await apiJson<Record<string, T[]>>(url);
      setItems(body[listKey] ?? []);
    } catch (e) {
      setLoadError(errText(e, "โหลดข้อมูลไม่สำเร็จ"));
    }
  }, [url, listKey]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (alive) await load();
    })();
    return () => {
      alive = false;
    };
  }, [load]);

  const draftOf = (key: string, t: T | null) => drafts[key] ?? toDraft(t);
  const edit = (key: string, t: T | null, col: string, value: string | boolean) =>
    setDrafts((d) => ({ ...d, [key]: { ...(d[key] ?? toDraft(t)), [col]: value } }));

  async function save(key: string, t: T | null) {
    const d = draftOf(key, t);
    const body: Record<string, unknown> = {};
    for (const c of columns) body[c.key] = c.kind === "number" ? numOut(String(d[c.key])) : d[c.key];
    const check = parse(body);
    if (!check.ok) {
      setErrors((e) => ({ ...e, [key]: check.error }));
      return;
    }
    setBusy(key);
    setErrors((e) => ({ ...e, [key]: "" }));
    try {
      const res = await apiJson<Record<string, T>>(url, { method: t ? "PUT" : "POST", body: t ? { ...body, id: t.id } : body });
      const saved = res[itemKey];
      setItems((list) => (list ? (t ? list.map((x) => (x.id === t.id ? saved : x)) : [...list, saved]) : list));
      setDrafts((dr) => {
        const next = { ...dr };
        delete next[key];
        return next;
      });
    } catch (e) {
      setErrors((er) => ({ ...er, [key]: errText(e, "บันทึกไม่สำเร็จ") }));
    } finally {
      setBusy(null);
    }
  }

  const row = (key: string, t: T | null) => {
    const d = draftOf(key, t);
    const dirty = !t || key in drafts;
    return (
      <tr key={key} className={`align-top ${t && key in drafts ? "bg-amber-500/10" : ""}`}>
        {columns.map((c) => (
          <td key={c.key} className="px-1 py-1">
            {c.kind === "bool" ? (
              <input type="checkbox" aria-label={c.label} checked={Boolean(d[c.key])} onChange={(e) => edit(key, t, c.key, e.target.checked)} />
            ) : (
              <input
                aria-label={c.label}
                inputMode={c.kind === "number" ? "decimal" : undefined}
                maxLength={c.max}
                value={String(d[c.key])}
                onChange={(e) => edit(key, t, c.key, e.target.value)}
                className={`${inputClass} ${c.w} px-1 ${c.kind === "number" ? "text-right tabular-nums" : ""}`}
              />
            )}
          </td>
        ))}
        <td className="whitespace-nowrap px-1 py-1">
          <div className="flex items-center gap-1">
            <button type="button" disabled={busy === key || !dirty} onClick={() => void save(key, t)} className={`${btn} bg-brand-600 text-white hover:bg-brand-700`}>
              {busy === key ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />} บันทึก
            </button>
            {!t || key in drafts ? (
              <button
                type="button"
                disabled={busy === key}
                aria-label="ยกเลิก"
                onClick={() =>
                  setDrafts((dr) => {
                    const next = { ...dr };
                    delete next[key];
                    return next;
                  })
                }
                className={`${btn} border border-slate-300`}
              >
                <X size={14} aria-hidden />
              </button>
            ) : null}
          </div>
          {t ? <p className="mt-0.5 text-slate-500">{fmtDateTime(t.updatedAt)}</p> : null}
          {errors[key] ? (
            <p role="alert" className="mt-0.5 max-w-56 whitespace-normal text-red-700">
              {errors[key]}
            </p>
          ) : null}
        </td>
      </tr>
    );
  };

  return (
    <Card
      title={title}
      action={
        items && !("new" in drafts) ? (
          <button type="button" className={buttonClass} onClick={() => setDrafts((d) => ({ ...d, new: toDraft(null) }))}>
            <Plus size={14} aria-hidden /> เพิ่ม
          </button>
        ) : null
      }
    >
      <div className="space-y-3">
        <p className="text-xs text-slate-500">{note}</p>
        {loadError ? <ErrorState message={loadError} /> : null}
        {!items && !loadError ? <LoadingState /> : null}
        {items && items.length === 0 && !("new" in drafts) ? <EmptyState message="ยังไม่มีรายการ" /> : null}
        {items && (items.length > 0 || "new" in drafts) ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-brand-50 text-brand-900">
                <tr>
                  {columns.map((c) => (
                    <th key={c.key} scope="col" className="px-1 py-2 font-semibold">
                      {c.label}
                    </th>
                  ))}
                  <th scope="col" className="px-1 py-2 font-semibold">บันทึก</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {items.map((t) => row(`id:${t.id}`, t))}
                {"new" in drafts ? row("new", null) : null}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

const TEST_COLUMNS: Column[] = [
  { key: "code", label: "รหัส", kind: "text", w: "w-20", max: 20 },
  { key: "name", label: "ชื่อรายการ", kind: "text", w: "w-40", max: 100 },
  { key: "unit", label: "หน่วย", kind: "text", w: "w-20", max: 30 },
  { key: "section", label: "งาน", kind: "text", w: "w-28", max: 60 },
  { key: "teaPct", label: "TEa %", kind: "number", w: "w-16" },
  { key: "sort", label: "ลำดับ", kind: "number", w: "w-14" },
  { key: "active", label: "ใช้งาน", kind: "bool", w: "" },
];

const PROGRAM_COLUMNS: Column[] = [
  { key: "name", label: "ชื่อโปรแกรม", kind: "text", w: "w-48", max: 100 },
  { key: "provider", label: "ผู้จัด (ค่าเริ่มต้น)", kind: "text", w: "w-40", max: 100 },
  { key: "targetPct", label: "เกณฑ์ผ่าน %", kind: "number", w: "w-16" },
  { key: "warnPct", label: "เกณฑ์เฝ้าระวัง %", kind: "number", w: "w-16" },
  { key: "sort", label: "ลำดับ", kind: "number", w: "w-14" },
  { key: "active", label: "ใช้งาน", kind: "bool", w: "" },
];

/** Test master (TEa) and EQA programme master. */
export function LabMasterEntry() {
  return (
    <div className="space-y-4">
      <MasterTable<QcTest>
        title="รายการตรวจสำหรับ IQC / Six Sigma"
        note="TEa % (Total allowable error) ใช้คำนวณ Sigma ค่าเริ่มต้นมาจากเกณฑ์ CLIA (2024) ที่เผยแพร่สาธารณะ (Sodium / Potassium แปลงเป็น % ที่ระดับปกติ) ห้องปฏิบัติการควรทบทวนและแก้ให้ตรงกับเกณฑ์ที่ใช้จริง · ไม่ลบรายการ ให้ยกเลิก “ใช้งาน” แทน"
        url="/api/lab/quality/tests"
        listKey="tests"
        itemKey="test"
        columns={TEST_COLUMNS}
        parse={parseTestInput}
      />
      <MasterTable<EqaProgram>
        title="โปรแกรม EQA"
        note="สถานะของรอบ: % analyte ที่ยอมรับได้ ≥ เกณฑ์ผ่าน = ผ่าน, ≥ เกณฑ์เฝ้าระวัง = เฝ้าระวัง, ต่ำกว่า = ไม่ผ่าน (ค่าเริ่มต้น 95 / 80) · ไม่ลบโปรแกรม ให้ยกเลิก “ใช้งาน” แทน"
        url="/api/lab/quality/programs"
        listKey="programs"
        itemKey="program"
        columns={PROGRAM_COLUMNS}
        parse={parseProgramInput}
      />
    </div>
  );
}

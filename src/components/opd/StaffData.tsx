"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, FolderTree, RefreshCw, ShieldAlert, X } from "lucide-react";

import { buttonGhostClass, LoadingState } from "../ui";

/**
 * Shared pieces of the staff-only origin sections (/opd and /opd/history).
 * RESTRICTED data: it is fetched only after the user opens a section, lives only in
 * the state of the open panel (unmounted = gone), and is never put in props of
 * public pages, URLs, storage, analytics or logs.
 */

export type StaffResult<T> =
  | { kind: "guest" }
  | { kind: "forbidden" }
  | { kind: "limited" }
  | { kind: "error" }
  | { kind: "ready"; data: T };

type Stored<T> = { url: string; version: string; result: StaffResult<T> };

/**
 * GET `url` (no-store, same-origin cookies). Refetches when `tick` changes or reload()
 * is called; an older response never overwrites a newer one (AbortController). Mount
 * it only while the section is open: unmounting drops the data.
 */
export function useStaffFetch<T>(
  url: string,
  tick: string,
  isValid: (d: unknown) => d is T,
  options?: {
    /** Data already loaded for this same url (e.g. a per-period cache): shown at once, no first fetch. */
    seed?: T | null;
    /** Called with every successful response (to fill that cache). */
    onReady?: (data: T) => void;
  },
) {
  const seed = options?.seed ?? null;
  const onReady = useRef(options?.onReady);
  useEffect(() => {
    onReady.current = options?.onReady;
  });
  const [manual, setManual] = useState(0);
  const version = `${tick}|${manual}`;
  const [stored, setStored] = useState<Stored<T> | null>(() =>
    seed !== null ? { url, version, result: { kind: "ready", data: seed } } : null,
  );
  const seededVersion = useRef(seed !== null ? version : null);

  useEffect(() => {
    if (seededVersion.current === version) return;
    const ctl = new AbortController();
    const done = (result: StaffResult<T>) => {
      if (ctl.signal.aborted) return;
      setStored({ url, version, result });
      if (result.kind === "ready") onReady.current?.(result.data);
    };
    (async () => {
      try {
        const r = await fetch(url, { cache: "no-store", credentials: "same-origin", signal: ctl.signal });
        if (r.status === 401) return done({ kind: "guest" });
        if (r.status === 403) return done({ kind: "forbidden" });
        if (r.status === 429) return done({ kind: "limited" });
        if (!r.ok) return done({ kind: "error" });
        const data: unknown = await r.json();
        done(isValid(data) ? { kind: "ready", data } : { kind: "error" });
      } catch {
        done({ kind: "error" });
      }
    })();
    return () => ctl.abort();
  }, [url, version, isValid]);

  // Data of another url (e.g. a different period) is never shown.
  const current = stored && stored.url === url ? stored : null;
  return {
    result: current ? current.result : null,
    refreshing: current !== null && current.version !== version,
    reload: () => setManual((m) => m + 1),
  };
}

function Notice({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "red" }) {
  return (
    <div className={`rounded-md p-3 text-sm ${tone === "red" ? "bg-red-50 text-red-800" : "bg-brand-50 text-slate-700"}`}>
      {children}
    </div>
  );
}

/** Loading / 401 / 403 / 429 / error states; children render only for ready data. */
export function StaffBody<T>({
  result,
  refreshing,
  loginNext,
  loadingText,
  errorText,
  children,
}: {
  result: StaffResult<T> | null;
  refreshing: boolean;
  /** Where the login link returns to, e.g. "/opd". */
  loginNext: string;
  loadingText: string;
  errorText: string;
  children: (data: T) => ReactNode;
}) {
  let status: string;
  let body: ReactNode = null;
  if (result === null) {
    status = loadingText;
    body = <LoadingState message={loadingText} />;
  } else if (result.kind === "guest") {
    status = "ข้อมูลนี้ดูได้เฉพาะเจ้าหน้าที่ที่เข้าสู่ระบบ";
    body = (
      <Notice>
        ข้อมูลแยกตามแผนกต้นทางดูได้เฉพาะเจ้าหน้าที่โรงพยาบาลที่เข้าสู่ระบบ{" "}
        <a href={`/login?next=${loginNext}`} className="font-medium text-brand-700 underline">
          เข้าสู่ระบบเจ้าหน้าที่
        </a>
      </Notice>
    );
  } else if (result.kind === "forbidden") {
    status = "บัญชีนี้ไม่มีสิทธิ์ดูข้อมูลนี้";
    body = <Notice>บัญชีนี้ไม่มีสิทธิ์ดูข้อมูลแยกตามแผนกต้นทาง</Notice>;
  } else if (result.kind === "limited") {
    status = "เปิดดูบ่อยเกินกำหนด";
    body = <Notice tone="red">เปิดดูบ่อยเกินกำหนด (30 ครั้งต่อนาที) กรุณารอสักครู่แล้วลองใหม่</Notice>;
  } else if (result.kind === "error") {
    status = errorText;
    body = <Notice tone="red">{errorText}</Notice>;
  } else {
    status = refreshing ? "กำลังอัปเดตข้อมูล" : "โหลดข้อมูลแล้ว";
    body = children(result.data);
  }
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {body}
    </>
  );
}

/** Notice that the data is internal. */
export function InternalNotice() {
  return (
    <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
      <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden />
      <span>
        ข้อมูลภายในสำหรับเจ้าหน้าที่ ห้ามเผยแพร่หรือนำไปแสดงต่อสาธารณะ ชื่อแผนกต้นทางอาจบ่งชี้บริการที่อ่อนไหว และบางกลุ่มมีผู้ป่วยน้อยมากจนระบุตัวได้
      </span>
    </p>
  );
}

/** A section that is closed by default; its children (and their fetch) exist only while open. */
export function StaffSection({
  title,
  intro,
  open,
  onToggle,
  children,
}: {
  title: string;
  intro: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = useId();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="rounded-lg border border-brand-100 bg-surface shadow-sm" aria-labelledby={`${panelId}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 px-4 py-2">
        <div>
          <h2 id={`${panelId}-title`} className="text-base font-semibold">
            {title}
          </h2>
          <p className="text-sm text-slate-700">{intro}</p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className={`${buttonGhostClass} !px-3 !py-2 !text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
        >
          <Chevron size={16} aria-hidden />
          {open ? "ซ่อนข้อมูล" : "แสดงข้อมูล"}
        </button>
      </div>
      <div id={panelId} className="min-w-0 space-y-3 p-4" hidden={!open}>
        {open ? children : null}
      </div>
    </section>
  );
}

const selectClass =
  "w-full min-w-40 rounded-md border border-slate-300 bg-surface px-2 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500";

export function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div className="min-w-40 flex-1 sm:max-w-xs">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={selectClass}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function RefreshButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`${buttonGhostClass} !px-3 !py-2 !text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
    >
      <RefreshCw size={16} aria-hidden className={busy ? "animate-spin" : undefined} />
      {busy ? "กำลังอัปเดต..." : "อัปเดตข้อมูล"}
    </button>
  );
}

export function WarnText({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1 text-sm text-amber-900">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/** The room a dialog is opened for (public name and code only). */
export type RoomTarget = { clinicCode: string; clinicName: string };

const RoomOpenContext = createContext<((t: RoomTarget, from: HTMLElement) => void) | null>(null);

/**
 * Holds which room's dialog is open. `render` draws the dialog; it exists (and fetches)
 * only while open, and closing it returns focus to the room button.
 */
export function RoomDialogProvider({
  render,
  children,
}: {
  render: (target: RoomTarget, close: () => void) => ReactNode;
  children: ReactNode;
}) {
  const [state, setState] = useState<{ target: RoomTarget; from: HTMLElement } | null>(null);
  const open = useCallback((t: RoomTarget, from: HTMLElement) => setState({ target: t, from }), []);
  const from = state?.from;
  const close = useCallback(() => {
    setState(null);
    from?.focus();
  }, [from]);
  return (
    <RoomOpenContext.Provider value={open}>
      {children}
      {state ? render(state.target, close) : null}
    </RoomOpenContext.Provider>
  );
}

/** A room name that opens its origin-department dialog (staff). Plain text when there is no provider. */
export function RoomButton({ clinicCode, clinicName }: RoomTarget) {
  const open = useContext(RoomOpenContext);
  if (!open) return <>{clinicName}</>;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`ดูแยกตามแผนกต้นทางของ ${clinicName}`}
      title="ดูแยกตามแผนกต้นทาง (เฉพาะเจ้าหน้าที่)"
      onClick={(e) => open({ clinicCode, clinicName }, e.currentTarget)}
      className="inline-flex cursor-pointer items-center gap-1 rounded text-left font-medium text-brand-800 underline decoration-dotted underline-offset-4 hover:text-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      {clinicName}
      <FolderTree aria-hidden className="h-4 w-4 shrink-0 text-brand-600" />
    </button>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Modal sheet: full screen on phones, wide on desktop; content scrolls inside. Esc / close button / backdrop close it. */
export function StaffDialog({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // Focus the close button, Esc closes, Tab stays inside, the page does not scroll behind it.
  useEffect(() => {
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = panel.current.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-slate-900/40" aria-hidden onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex h-full w-full flex-col bg-surface shadow-xl sm:max-w-5xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-brand-100 px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold">
              {title}
            </h2>
            {subtitle ? <p className="text-sm text-slate-700">{subtitle}</p> : null}
          </div>
          <button
            ref={closeBtn}
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-md p-2 text-slate-600 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            aria-label="ปิด"
          >
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="min-w-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">{children}</div>
      </div>
    </div>
  );
}

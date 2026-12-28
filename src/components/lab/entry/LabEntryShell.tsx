import Link from "next/link";
import { ArrowLeft, ClipboardList, FlaskConical, ListChecks, LogIn, ShieldOff, UserCog } from "lucide-react";

import { loginHref } from "@/lib/auth/redirect";
import type { LabQualityAccess } from "@/lib/lab/quality-access";
import { buttonClass, Card, ErrorState } from "../../ui";

export type LabEntryTab = "iqc" | "eqa" | "master" | "editors";

const tabCls = "inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium";

/** Server-side gate + tabs of /lab/entry (the APIs check the permission again). */
export function LabEntryShell({
  active,
  access,
  storeError,
  children,
}: {
  active: LabEntryTab;
  access: LabQualityAccess | null;
  storeError: boolean;
  children: React.ReactNode;
}) {
  const header = (
    <div className="space-y-1">
      <h1 className="text-base font-semibold">กรอกข้อมูลคุณภาพห้องปฏิบัติการ (IQC/EQA)</h1>
      <Link href="/lab?tab=quality" className="inline-flex items-center gap-1 text-xs text-brand-700 underline">
        <ArrowLeft size={12} aria-hidden /> กลับหน้าคุณภาพ IQC/EQA
      </Link>
    </div>
  );
  if (storeError) return <ErrorState message="ไม่สามารถตรวจสอบสิทธิ์ผู้ใช้ได้ในขณะนี้ กรุณาลองใหม่" />;
  const session = access?.session ?? null;
  if (!session) {
    return (
      <>
        {header}
        <Card title="กรุณาเข้าสู่ระบบ">
          <div className="space-y-3 text-xs">
            <p>การกรอกข้อมูล IQC/EQA ต้องเข้าสู่ระบบด้วยบัญชีเจ้าหน้าที่ที่ได้รับสิทธิ์กรอกข้อมูล Lab หรือผู้ดูแลระบบ</p>
            <Link href={loginHref("/lab/entry")} className={buttonClass}>
              <LogIn size={14} aria-hidden /> เข้าสู่ระบบ
            </Link>
          </div>
        </Card>
      </>
    );
  }
  if (!access?.ready) {
    return (
      <>
        {header}
        <ErrorState message="ยังไม่ได้ติดตั้งตารางคุณภาพห้องปฏิบัติการ (db/027) กรุณาแจ้งผู้ดูแลระบบ" />
      </>
    );
  }
  if (!access.canEdit) {
    return (
      <>
        {header}
        <Card>
          <div className="space-y-2 text-xs">
            <p className="flex items-center gap-1 text-sm font-semibold text-red-700">
              <ShieldOff size={16} aria-hidden /> ไม่มีสิทธิ์กรอกข้อมูล Lab
            </p>
            <p>บัญชีของคุณยังไม่ได้รับสิทธิ์กรอกข้อมูลคุณภาพห้องปฏิบัติการ กรุณาติดต่อผู้ดูแลระบบให้เพิ่มสิทธิ์ที่เมนู “สิทธิ์ผู้กรอก”</p>
          </div>
        </Card>
      </>
    );
  }
  const tabs = [
    { key: "iqc", label: "IQC รายเดือน", Icon: FlaskConical },
    { key: "eqa", label: "EQA รายรอบ", Icon: ClipboardList },
    { key: "master", label: "รายการตรวจ / โปรแกรม", Icon: ListChecks },
    ...(access.isAdmin ? [{ key: "editors", label: "สิทธิ์ผู้กรอก", Icon: UserCog }] : []),
  ] as const;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        {header}
        <nav className="flex flex-wrap gap-2" aria-label="เมนูกรอกข้อมูลคุณภาพ">
          {tabs.map((t) => (
            <Link
              key={t.key}
              href={`/lab/entry?tab=${t.key}`}
              aria-current={active === t.key ? "page" : undefined}
              className={`${tabCls} ${active === t.key ? "bg-brand-700 text-white" : "bg-brand-50 text-brand-800 hover:bg-brand-100"}`}
            >
              <t.Icon size={14} aria-hidden /> {t.label}
            </Link>
          ))}
        </nav>
      </div>
      {children}
      <p className="text-xs text-slate-500">
        ผู้กรอก: {session.name} · ทุกการเพิ่ม/แก้ไข/ลบถูกบันทึกประวัติ (ผู้ทำ เวลา ค่าเดิม/ค่าใหม่) · กรอกเฉพาะค่าสรุป QC ห้ามกรอกข้อมูลผู้ป่วย
      </p>
    </div>
  );
}

import type { Metadata } from "next";
import { connection } from "next/server";

import { LabEntryShell, type LabEntryTab } from "@/components/lab/entry/LabEntryShell";
import { LabEditorsAdmin } from "@/components/lab/entry/LabEditorsAdmin";
import { LabEqaEntry } from "@/components/lab/entry/LabEqaEntry";
import { LabIqcEntry } from "@/components/lab/entry/LabIqcEntry";
import { LabMasterEntry } from "@/components/lab/entry/LabMasterEntry";
import { fiscalYearOf } from "@/lib/lab/period";
import { getLabQualityAccess, type LabQualityAccess } from "@/lib/lab/quality-access";

export const metadata: Metadata = {
  title: "กรอกข้อมูลคุณภาพ IQC/EQA | ห้องปฏิบัติการ (Lab) โรงพยาบาลบางระกำ",
  robots: { index: false, follow: false },
};

type Params = Record<string, string | string[] | undefined>;

const TABS: readonly LabEntryTab[] = ["iqc", "eqa", "master", "editors"];

async function loadAccess(): Promise<{ access: LabQualityAccess | null; storeError: boolean }> {
  try {
    return { access: await getLabQualityAccess(), storeError: false };
  } catch {
    return { access: null, storeError: true };
  }
}

/** Today in Asia/Bangkok, "YYYY-MM-DD". */
function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/**
 * /lab/entry: lab staff key in IQC (monthly) and EQA rounds, edit the test /
 * programme masters; admins also grant who may enter (db/027). The APIs
 * (/api/lab/quality/*) check the permission again on every request.
 */
export default async function LabEntryPage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const raw = (await searchParams).tab;
  const t = (Array.isArray(raw) ? raw[0] : raw) as LabEntryTab | undefined;
  const { access, storeError } = await loadAccess();
  const tab: LabEntryTab = t && TABS.includes(t) && (t !== "editors" || access?.isAdmin) ? t : "iqc";
  const now = today();
  return (
    <LabEntryShell active={tab} access={access} storeError={storeError}>
      {tab === "iqc" ? <LabIqcEntry defaultMonth={now.slice(0, 7)} /> : null}
      {tab === "eqa" ? <LabEqaEntry defaultFy={fiscalYearOf(now)} today={now} /> : null}
      {tab === "master" ? <LabMasterEntry /> : null}
      {tab === "editors" ? <LabEditorsAdmin /> : null}
    </LabEntryShell>
  );
}

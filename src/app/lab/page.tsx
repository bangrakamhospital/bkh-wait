import type { Metadata } from "next";
import { getLabDashboard } from "@/lib/lab/dashboard";
import { getLabQualityAccess } from "@/lib/lab/quality-access";
import type { LabResult } from "@/lib/lab/types";
import { LabView } from "@/components/lab/LabView";
import { EmptyState, ErrorState } from "@/components/ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "ห้องปฏิบัติการ (Lab) | ระบบบริหารเตียงและการรอคอย โรงพยาบาลบางระกำ",
};

type Params = Record<string, string | string[] | undefined>;

async function load(params: Params): Promise<LabResult | null> {
  try {
    return await getLabDashboard(params);
  } catch {
    return null;
  }
}

/** The entry link of the quality tab: signed in and allowed to key in (never fails the page). */
async function canEnterQuality(result: LabResult | null): Promise<boolean> {
  if (result?.status !== "ok" || result.data.tab !== "quality") return false;
  try {
    return (await getLabQualityAccess()).canEdit;
  } catch {
    return false;
  }
}

/** Lab dashboard (public, aggregates only): PostgreSQL db/026 + db/027, src/lib/lab/*. */
export default async function LabPage({ searchParams }: { searchParams: Promise<Params> }) {
  const result = await load(await searchParams);
  const canEnter = await canEnterQuality(result);
  return (
    <>
      <div className="space-y-1">
        <h1 className="text-base font-semibold">ห้องปฏิบัติการ (Lab)</h1>
        <p className="text-xs text-slate-500">
          ปริมาณงาน ระยะเวลารายงานผล การยกเลิก ค่าวิกฤต และรายได้ จาก HOSxP · คุณภาพ IQC/EQA กรอกโดยห้องปฏิบัติการ · ปีงบประมาณ 1 ต.ค. - 30 ก.ย.
        </p>
      </div>
      {result === null ? (
        <ErrorState message="ไม่สามารถโหลดข้อมูลห้องปฏิบัติการได้ กรุณาลองใหม่อีกครั้ง" />
      ) : result.status === "empty" ? (
        <EmptyState message={result.message} />
      ) : (
        <>
          {result.notice ? (
            <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              {result.notice}
            </div>
          ) : null}
          <LabView data={result.data} canEnter={canEnter} />
        </>
      )}
    </>
  );
}

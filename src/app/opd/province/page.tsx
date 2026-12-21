import type { Metadata } from "next";
import { getOpdProvince } from "@/lib/opd/province";
import type { ProvinceResult } from "@/lib/opd/province-types";
import { OpdTabs } from "@/components/opd/OpdTabs";
import { ProvinceView } from "@/components/opd/province/ProvinceView";
import { EmptyState, ErrorState } from "@/components/ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "เวลารอคอยผู้ป่วยนอก แบบจังหวัด | ระบบบริหารเตียงและการรอคอย โรงพยาบาลบางระกำ",
};

type Params = Record<string, string | string[] | undefined>;

async function load(params: Params): Promise<ProvinceResult | null> {
  try {
    return await getOpdProvince(params);
  } catch {
    return null;
  }
}

export default async function OpdProvincePage({ searchParams }: { searchParams: Promise<Params> }) {
  const result = await load(await searchParams);
  return (
    <>
      <OpdTabs active="province" />
      <div className="space-y-1">
        <h1 className="text-base font-semibold">ระยะเวลารอคอยแผนกผู้ป่วยนอก (แบบจังหวัด)</h1>
        <p className="text-xs text-slate-500">นิยามตาม query จังหวัด · เป้าหมายรวมไม่เกิน 120 นาที</p>
      </div>
      {result === null ? (
        <ErrorState message="ไม่สามารถโหลดข้อมูลแบบจังหวัดได้ กรุณาลองใหม่อีกครั้ง" />
      ) : result.status === "empty" ? (
        <EmptyState message={result.message} />
      ) : (
        <>
          {result.notice ? (
            <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              {result.notice}
            </div>
          ) : null}
          <ProvinceView view={result.data} />
        </>
      )}
    </>
  );
}

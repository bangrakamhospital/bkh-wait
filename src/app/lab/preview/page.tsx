import { notFound } from "next/navigation";
import { parseTab, single } from "@/lib/lab/period";
import { LabView } from "@/components/lab/LabView";
import { previewLab } from "./fixture";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

/**
 * DEV ONLY: /lab with SYNTHETIC data (./fixture.ts) to look at the layout
 * without PostgreSQL / HOSxP. 404 in production builds.
 */
export default async function LabPreviewPage({ searchParams }: { searchParams: Promise<Params> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const tab = parseTab(single((await searchParams).tab));
  return (
    <>
      <h1 className="text-base font-semibold">
        ตัวอย่างหน้า /lab <span className="ml-2 text-xs font-normal text-red-600">ข้อมูลสมมติสำหรับพัฒนา ไม่ใช่ข้อมูลจริง</span>
      </h1>
      <LabView data={previewLab(tab)} basePath="/lab/preview" canEnter />
    </>
  );
}

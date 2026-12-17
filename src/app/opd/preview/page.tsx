import { notFound } from "next/navigation";
import { OpdTabs } from "@/components/opd/OpdTabs";
import { OpdView } from "@/components/opd/OpdView";
import { previewBoard, previewBottleneck } from "./fixture";

export const dynamic = "force-dynamic";

/**
 * DEV ONLY: /opd with SYNTHETIC data (./fixture.ts) to look at the layout
 * without PostgreSQL / HOSxP. 404 in production builds.
 */
export default function OpdPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <>
      <OpdTabs active="today" />
      <h1 className="text-base font-semibold">
        ตัวอย่างหน้า /opd <span className="ml-2 text-xs font-normal text-red-600">ข้อมูลสมมติสำหรับพัฒนา ไม่ใช่ข้อมูลจริง</span>
      </h1>
      <OpdView board={previewBoard} todayStd={null} bottleneck={previewBottleneck()} />
    </>
  );
}

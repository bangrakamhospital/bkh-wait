import Link from "next/link";
import { periodQuery } from "@/lib/lab/period";
import { LAB_TABS, type LabPeriod, type LabTab } from "@/lib/lab/types";

/** Section tabs of /lab; every link keeps the period. */
export function LabTabs({ active, period, basePath = "/lab" }: { active: LabTab; period: LabPeriod; basePath?: string }) {
  return (
    <nav aria-label="หมวดข้อมูลห้องปฏิบัติการ" className="flex flex-wrap gap-x-1 border-b border-brand-100">
      {LAB_TABS.map((t) => {
        const isActive = t.key === active;
        return (
          <Link
            key={t.key}
            href={`${basePath}?${periodQuery(period, t.key)}`}
            aria-current={isActive ? "page" : undefined}
            scroll={false}
            className={`-mb-px whitespace-nowrap rounded-t-md border-b-2 px-3 py-2 text-sm sm:px-4 ${
              isActive ? "border-brand-600 font-semibold text-brand-700" : "border-transparent text-slate-600 hover:bg-brand-50"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

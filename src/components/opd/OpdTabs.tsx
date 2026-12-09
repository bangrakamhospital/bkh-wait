import Link from "next/link";

const tabs = [
  { key: "today", href: "/opd", label: "วันนี้ (เรียลไทม์)" },
  { key: "history", href: "/opd/history", label: "สถิติย้อนหลัง" },
  { key: "province", href: "/opd/province", label: "แบบจังหวัด" },
] as const;

export type OpdTabKey = (typeof tabs)[number]["key"];

/** Tab links shared by /opd, /opd/history and /opd/province. */
export function OpdTabs({ active }: { active: OpdTabKey }) {
  return (
    <nav aria-label="มุมมองข้อมูลผู้ป่วยนอก" className="flex flex-wrap gap-x-1 border-b border-brand-100">
      {tabs.map((t) => {
        const isActive = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={isActive ? "page" : undefined}
            className={`-mb-px whitespace-nowrap rounded-t-md border-b-2 px-3 py-2 sm:px-4 text-sm ${
              isActive
                ? "border-brand-600 font-semibold text-brand-700"
                : "border-transparent text-slate-600 hover:bg-brand-50"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

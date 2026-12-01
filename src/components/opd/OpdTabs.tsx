import Link from "next/link";

const tabs = [
  { key: "today", href: "/opd", label: "วันนี้ (เรียลไทม์)" },
  { key: "history", href: "/opd/history", label: "สถิติย้อนหลัง" },
] as const;

/** Tab links shared by /opd and /opd/history. */
export function OpdTabs({ active }: { active: "today" | "history" }) {
  return (
    <nav aria-label="มุมมองข้อมูลผู้ป่วยนอก" className="flex gap-1 border-b border-brand-100">
      {tabs.map((t) => {
        const isActive = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={isActive ? "page" : undefined}
            className={`-mb-px rounded-t-md border-b-2 px-4 py-2 text-sm ${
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

"use client";

import { useRouter } from "next/navigation";
import type { MouseEvent, ReactNode } from "react";
import { inputClass } from "../../ui";

/**
 * The month select of /opd/province. The options and their links come from
 * the server (only months that have data), so nothing typed by a user is
 * ever navigated to.
 */
export function ProvinceMonthSelect({
  value,
  options,
}: {
  value: string;
  options: readonly { value: string; label: string; href: string }[];
}) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      เดือน
      <select
        className={inputClass.replace("w-full", "w-auto")}
        value={value}
        onChange={(e) => {
          const option = options.find((o) => o.value === e.target.value);
          if (option) router.push(option.href, { scroll: false });
        }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * A month row of level 1: the whole row opens the month. The month name
 * inside it is a real link (keyboard, middle click, copy link), so a click
 * on that link is left to it.
 */
export function ProvinceRowLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const open = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("a")) return;
    router.push(href);
  };
  return (
    <tr className={`cursor-pointer hover:bg-brand-50 ${className ?? ""}`} onClick={open}>
      {children}
    </tr>
  );
}

/** The same for a card on phones. */
export function ProvinceCardLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const open = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("a")) return;
    router.push(href);
  };
  return (
    <li className={`cursor-pointer ${className ?? ""}`} onClick={open}>
      {children}
    </li>
  );
}

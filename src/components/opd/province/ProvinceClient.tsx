"use client";

import { useRouter } from "next/navigation";
import { inputClass } from "../../ui";

/**
 * The month select of /opd/province. The options and their links come from
 * the server (only months that have data), so nothing typed by a user is
 * ever navigated to. "" = a date range chosen with the form (no month).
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
    <label className="flex items-center gap-2 text-xs text-slate-700">
      เดือน
      <select
        className={inputClass.replace("w-full", "w-auto")}
        value={value}
        onChange={(e) => {
          const option = options.find((o) => o.value === e.target.value);
          if (option) router.push(option.href, { scroll: false });
        }}
      >
        {value === "" ? <option value="">ช่วงวันที่ที่เลือก</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

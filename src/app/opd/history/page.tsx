import type { Metadata } from "next";
import { getOpdHistory } from "@/lib/opd/history";
import type { OpdHistoryResult } from "@/lib/opd/history-types";
import { OpdTabs } from "@/components/opd/OpdTabs";
import { HistoryPeriodPicker } from "@/components/opd/history/HistoryPeriodPicker";
import { HistoryView } from "@/components/opd/history/HistoryView";
import { EmptyState, ErrorState } from "@/components/ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "สถิติเวลารอย้อนหลัง ผู้ป่วยนอก | ระบบบริหารเตียงและการรอคอย โรงพยาบาลบางระกำ",
};

type Params = Record<string, string | string[] | undefined>;

const PERIOD_KEYS = ["mode", "date", "from", "to", "month", "y"] as const;

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

async function load(params: Params): Promise<OpdHistoryResult | null> {
  try {
    return await getOpdHistory(params);
  } catch {
    return null;
  }
}

export default async function OpdHistoryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const result = await load(params);

  // Period parameters as given in the URL (without clinic): used to build links that keep the period.
  const query = new URLSearchParams();
  for (const k of PERIOD_KEYS) {
    const v = first(params[k]);
    if (v) query.set(k, v);
  }
  const baseQuery = query.toString();
  const clinicParam = first(params.clinic) ?? null;
  // with ?clinic=: what the steps filter keeps when it changes
  const linkQuery = new URLSearchParams(query);
  if (clinicParam) linkQuery.set("clinic", clinicParam);
  // the steps filter (?shift= / ?group=, normalized by the server) is kept when the period changes
  const keep =
    result?.status === "ok" && !result.data.stepsFilter.isDefault
      ? { shift: result.data.stepsFilter.shift, group: result.data.stepsFilter.group }
      : null;

  return (
    <>
      <OpdTabs active="history" />
      <div className="space-y-1">
        <h1 className="text-base font-semibold">สถิติเวลารอย้อนหลัง (ผู้ป่วยนอก)</h1>
        <p className="text-xs text-slate-500">แสดงเฉพาะวันที่ปิดยอดแล้ว (ไม่รวมวันนี้)</p>
      </div>

      {result === null ? (
        <ErrorState message="ไม่สามารถโหลดสถิติย้อนหลังได้ กรุณาลองใหม่อีกครั้ง" />
      ) : result.status === "empty" ? (
        <EmptyState message={result.message} />
      ) : result.status === "invalid" ? (
        <>
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {result.message}
          </div>
          {result.minDate && result.maxDate ? (
            <HistoryPeriodPicker
              key={`invalid-${baseQuery}`}
              mode="month"
              from={result.maxDate}
              to={result.maxDate}
              minDate={result.minDate}
              maxDate={result.maxDate}
              clinic={clinicParam}
            />
          ) : null}
        </>
      ) : (
        <>
          <HistoryPeriodPicker
            key={`${result.data.period.mode}-${result.data.period.from}-${result.data.period.to}`}
            mode={result.data.period.mode}
            from={result.data.period.from}
            to={result.data.period.to}
            minDate={result.data.minDate}
            maxDate={result.data.maxDate}
            clinic={clinicParam}
            stepsFilter={keep}
          />
          <HistoryView data={result.data} baseQuery={baseQuery} linkQuery={linkQuery.toString()} />
        </>
      )}
    </>
  );
}

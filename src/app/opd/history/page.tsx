import type { Metadata } from "next";
import { withClinicDisplayNames } from "@/lib/opd/clinic-name";
import { getOpdHistory } from "@/lib/opd/history";
import { getOpdHistoryStd } from "@/lib/opd/history-std";
import type { HistoryStd } from "@/lib/opd/history-std-types";
import type { OpdHistory, OpdHistoryResult } from "@/lib/opd/history-types";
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
  // with ?clinic=: what the steps filter keeps when it changes (the period and the clinic)
  const linkQuery = new URLSearchParams(query);
  if (clinicParam) linkQuery.set("clinic", clinicParam);

  return (
    <>
      <OpdTabs active="history" />
      <div className="space-y-1">
        <h1 className="text-base font-semibold">สถิติเวลารอย้อนหลัง (ผู้ป่วยนอก) ตาม query มาตรฐานจังหวัด</h1>
        <p className="text-xs text-slate-500">แสดงเฉพาะวันที่ผ่านไปแล้ว (ไม่รวมวันนี้) แยกตามแผนก (main_dep) เหมือนแท็บแบบจังหวัด</p>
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
        <HistoryResult data={result.data} clinicParam={clinicParam} baseQuery={baseQuery} linkQuery={linkQuery.toString()} />
      )}
    </>
  );
}

/**
 * Filter card (period + steps filter, ?shift= / ?group= normalized by the server and kept when the
 * period changes) and everything below it. Clinic names are display names (HOSxP bracket notes left
 * out) for the page and its Excel file; the APIs keep the full names.
 */
async function loadStd(data: OpdHistory): Promise<HistoryStd | null | undefined> {
  try {
    return await getOpdHistoryStd(data.period.from, data.period.to, data.granularity, data.stepsFilter);
  } catch {
    return undefined;
  }
}

async function HistoryResult({
  data: raw,
  clinicParam,
  baseQuery,
  linkQuery,
}: {
  data: OpdHistory;
  clinicParam: string | null;
  baseQuery: string;
  linkQuery: string;
}) {
  const data: OpdHistory = { ...raw, clinics: withClinicDisplayNames(raw.clinics) };
  const { period, stepsFilter } = data;
  // the standard query (db/022): undefined = could not be loaded
  const std = await loadStd(data);
  return (
    <>
      <HistoryPeriodPicker
        key={`${period.mode}-${period.from}-${period.to}-${stepsFilter.shift}-${stepsFilter.group}`}
        mode={period.mode}
        from={period.from}
        to={period.to}
        minDate={data.minDate}
        maxDate={data.maxDate}
        clinic={clinicParam}
        stepsFilter={{ shift: stepsFilter.shift, group: stepsFilter.group }}
        linkQuery={linkQuery}
      />
      <HistoryView data={data} std={std} baseQuery={baseQuery} />
    </>
  );
}

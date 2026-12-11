"use client";

import { useSyncExternalStore } from "react";
import { ChartColumn } from "lucide-react";

/** bkh-kpi (KPI dashboard): same host as this app, port 82. */
const KPI_PORT = 82;

const noSubscribe = () => () => {};

/**
 * Header link to the KPI dashboard on the host name the user opened this app
 * with (IP or name), so it works on every address. Browser only: rendered
 * after hydration.
 */
export function KpiLink({ className }: { className: string }) {
  const href = useSyncExternalStore(
    noSubscribe,
    () => `https://${window.location.hostname}:${KPI_PORT}/`,
    () => null,
  );
  if (!href) return null;
  return (
    <a href={href} className={className}>
      <ChartColumn size={16} aria-hidden /> KPI โรงพยาบาล
    </a>
  );
}

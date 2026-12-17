"use client";

import dynamic from "next/dynamic";
import type { BottleneckMeasureKey } from "@/lib/opd/bottleneck-types";
import type { ClinicWait, OpdFlow } from "@/lib/opd/types";
import type { SceneHeat } from "./bottleneck/heat";
import { LoadingState } from "../ui";

const OpdScene = dynamic(() => import("./OpdScene"), {
  ssr: false,
  loading: () => (
    <div className="h-[420px]">
      <LoadingState message="กำลังโหลดแบบจำลอง 3 มิติ..." />
    </div>
  ),
});

/** heat / selected / onSelect: the bottleneck of today (optional; without it the hall shows the queues only). */
export function OpdSceneLoader({
  flow,
  clinics,
  heat = null,
  selected = null,
  onSelect,
}: {
  flow: OpdFlow | null;
  clinics: ClinicWait[];
  heat?: SceneHeat | null;
  selected?: BottleneckMeasureKey | null;
  onSelect?: (k: BottleneckMeasureKey) => void;
}) {
  return <OpdScene flow={flow} clinics={clinics} heat={heat} selected={selected} onSelect={onSelect} />;
}

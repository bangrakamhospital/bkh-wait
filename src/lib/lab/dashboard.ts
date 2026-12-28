import "server-only";

import { isWaitDbConfigured, withPgTransaction } from "@/lib/db/pg";

import type { LabParams } from "./period";
import { loadLabDashboard } from "./read";
import type { LabResult } from "./types";

/**
 * Lab dashboard (/lab, public): read ONLY from PostgreSQL (db/026), one
 * REPEATABLE READ snapshot, so every figure of the page is of the same
 * computed days. The web app never connects to HOSxP.
 */
export async function getLabDashboard(params: LabParams): Promise<LabResult> {
  if (!isWaitDbConfigured()) return { status: "empty", message: "ยังไม่ได้ตั้งค่าฐานข้อมูล" };
  return withPgTransaction((tx) => loadLabDashboard(tx, params), { snapshot: true });
}

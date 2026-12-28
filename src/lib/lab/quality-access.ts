import "server-only";

import { hitRequestLimit } from "@/lib/auth/rate-limit";
import { getSession, type Session } from "@/lib/auth/session";
import { isWaitDbConfigured, pgQuery } from "@/lib/db/pg";
import { ApiError } from "@/lib/http";

import { canEditLabQuality, type QualityActor } from "./quality";
import { hasQualityTables, isLabEditor } from "./quality-store";

/**
 * Who may key in IQC / EQA (rule: canEditLabQuality in ./quality.ts):
 * admin always, staff listed in wait.lab_editor, never partner. Re-read
 * on every request (as the session itself), so a revoked grant applies on
 * the next request. Granting editors is admin only.
 */

export interface LabQualityAccess {
  session: Session | null;
  canEdit: boolean;
  isAdmin: boolean;
  /** db/027 applied. */
  ready: boolean;
}

const pool = { query: pgQuery };

export async function getLabQualityAccess(): Promise<LabQualityAccess> {
  const session = await getSession();
  if (!session || !isWaitDbConfigured()) return { session, canEdit: false, isAdmin: session?.role === "admin", ready: false };
  const ready = await hasQualityTables(pool);
  const listed = ready && session.role === "staff" ? await isLabEditor(pool, session.username) : false;
  return { session, canEdit: ready && canEditLabQuality(session.role, listed), isAdmin: session.role === "admin", ready };
}

const RATE_MAX = 240;
const RATE_WINDOW_MS = 60_000;

function limit(session: Session) {
  const retry = hitRequestLimit(`labq|${session.username}`, RATE_MAX, RATE_WINDOW_MS);
  if (retry > 0) {
    throw new ApiError(429, "RATE_LIMITED", "เรียกใช้งานถี่เกินไป กรุณาลองใหม่ภายหลัง", { "Retry-After": String(retry) });
  }
}

/** API gate: 401 without a session, 403 when not allowed, 503 before db/027. */
export async function requireLabEditor(opts: { adminOnly?: boolean } = {}): Promise<{ session: Session; actor: QualityActor }> {
  const access = await getLabQualityAccess();
  const session = access.session;
  if (!session) throw new ApiError(401, "UNAUTHENTICATED", "กรุณาเข้าสู่ระบบ");
  if (opts.adminOnly ? !access.isAdmin : !access.canEdit) {
    if (!access.ready && (access.isAdmin || session.role === "staff")) {
      throw new ApiError(503, "SYNC_NOT_READY", "ยังไม่ได้ติดตั้งตารางคุณภาพห้องปฏิบัติการ (db/027)");
    }
    throw new ApiError(403, "FORBIDDEN", opts.adminOnly ? "เฉพาะผู้ดูแลระบบเท่านั้น" : "บัญชีนี้ไม่มีสิทธิ์กรอกข้อมูลคุณภาพห้องปฏิบัติการ");
  }
  if (!access.ready) throw new ApiError(503, "SYNC_NOT_READY", "ยังไม่ได้ติดตั้งตารางคุณภาพห้องปฏิบัติการ (db/027)");
  limit(session);
  return { session, actor: { id: session.username, name: session.name, actor: session.actor } };
}

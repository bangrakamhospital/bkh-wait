import "server-only";

import { ApiError, validation } from "@/lib/http";

import type { Parsed } from "./quality";
import type { WriteResult } from "./quality-store";

/** Helpers of /api/lab/quality/* (route handlers). */

const MESSAGES = {
  not_found: [404, "NOT_FOUND", "ไม่พบรายการนี้ (อาจถูกลบไปแล้ว)"],
  conflict: [409, "CONFLICT", "มีรายการนี้อยู่แล้ว"],
  unknown_test: [400, "VALIDATION", "ไม่พบรายการตรวจที่เลือก"],
  unknown_program: [400, "VALIDATION", "ไม่พบโปรแกรม EQA ที่เลือก"],
} as const;

/** The value of a WriteResult, or the matching ApiError. */
export function unwrap<T>(r: WriteResult<T>, conflictMessage?: string): T {
  if (r.ok) return r.value;
  const [status, code, message] = MESSAGES[r.error];
  throw new ApiError(status, code, r.error === "conflict" && conflictMessage ? conflictMessage : message);
}

/** The value of a Parsed, or a 400 VALIDATION. */
export function parsed<T>(r: Parsed<T>): T {
  if (!r.ok) throw validation(r.error);
  return r.value;
}

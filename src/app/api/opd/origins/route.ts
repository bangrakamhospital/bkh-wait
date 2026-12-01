import type { NextRequest } from "next/server";

import { hitRequestLimit } from "@/lib/auth/rate-limit";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { ApiError, assertSameOriginRead, errorResponse, json, requireSession } from "@/lib/http";
import { getLiveOrigins } from "@/lib/opd/origins";

// RESTRICTED: today's OPD figures by origin department, not suppressed.
// Same rules as /api/opd/waiters, but without an audit row: aggregates only
// (docs/api.md). No parameters.
const RATE_MAX = 30;
const RATE_WINDOW_MS = 60_000;

export async function GET(request: NextRequest) {
  try {
    const session = await requireSession(STAFF_ROLES);
    assertSameOriginRead(request.headers);
    const retry = hitRequestLimit(`opd-origins|${session.username}`, RATE_MAX, RATE_WINDOW_MS);
    if (retry) {
      throw new ApiError(429, "RATE_LIMITED", `เกิน ${RATE_MAX} ครั้งต่อนาที`, { "Retry-After": String(retry) });
    }
    return json(await getLiveOrigins(), 200, { Vary: "Cookie" });
  } catch (err) {
    return errorResponse(err, "api/opd/origins");
  }
}

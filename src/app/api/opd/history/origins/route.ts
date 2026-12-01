import type { NextRequest } from "next/server";

import { hitRequestLimit } from "@/lib/auth/rate-limit";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { ApiError, assertSameOriginRead, errorResponse, json, requireSession } from "@/lib/http";
import { getHistoryOrigins } from "@/lib/opd/origins";

// RESTRICTED: the service steps of a period by origin department, not
// suppressed. Same rules as /api/opd/waiters, but without an audit row:
// aggregates only (docs/api.md). Bad periods answer 200 with status
// "invalid" and a message, as the page does.
const RATE_MAX = 30;
const RATE_WINDOW_MS = 60_000;
const PARAMS = ["mode", "date", "from", "to", "month", "y"];

export async function GET(request: NextRequest) {
  try {
    const session = await requireSession(STAFF_ROLES);
    assertSameOriginRead(request.headers);
    const retry = hitRequestLimit(`opd-history-origins|${session.username}`, RATE_MAX, RATE_WINDOW_MS);
    if (retry) {
      throw new ApiError(429, "RATE_LIMITED", `เกิน ${RATE_MAX} ครั้งต่อนาที`, { "Retry-After": String(retry) });
    }
    // As the page's searchParams: a repeated parameter is an array (refused).
    const query = request.nextUrl.searchParams;
    const params = Object.fromEntries(
      PARAMS.map((name) => {
        const values = query.getAll(name);
        return [name, values.length > 1 ? values : values[0]];
      }),
    );
    return json(await getHistoryOrigins(params), 200, { Vary: "Cookie" });
  } catch (err) {
    return errorResponse(err, "api/opd/history/origins");
  }
}

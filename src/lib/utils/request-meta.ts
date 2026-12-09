import type { NextRequest } from "next/server";

import { getClientIp } from "./rate-limit";

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

/** Extracts audit metadata (IP + user agent) for activity logging. */
export function getRequestMeta(req: NextRequest): RequestMeta {
  return {
    ip: getClientIp(req),
    userAgent: req.headers.get("user-agent") ?? undefined,
  };
}

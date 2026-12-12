import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { updateProfileSchema } from "@/lib/validations/account.schema";
import { getProfile, updateProfile } from "@/services/account.service";

/**
 * GET /api/account/profile — the signed-in customer's own profile.
 * PATCH /api/account/profile — edit `name` / `phone` (never the email).
 *
 * Both are self-service: the id always comes from the session, so there
 * is no path parameter to address somebody else's account.
 */
export const GET = withApiHandler(async () => {
  const actor = await requireAuth();

  return ok(await getProfile(actor.id));
});

export const PATCH = withApiHandler(async (req: NextRequest) => {
  const actor = await requireAuth();

  const body: unknown = await req.json();
  const input = updateProfileSchema.parse(body);

  const profile = await updateProfile(actor.id, input, actor, getRequestMeta(req));

  return ok(profile);
});

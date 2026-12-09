import type { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { objectIdSchema } from "@/lib/validations/common";
import { setPermissionsSchema } from "@/lib/validations/moderator.schema";
import { setModeratorPermissions } from "@/services/moderators.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * PATCH /api/moderators/[id]/permissions
 *
 * Replaces the moderator's entire permission set.
 *
 * **Super Admin only** — this is the escalation-sensitive endpoint: anyone who
 * can write here could grant themselves every permission. The change is also
 * written to `activity_logs` (previous + new key sets).
 */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requireRole("super_admin");

  const { id } = await ctx.params;
  const moderatorId = objectIdSchema.parse(id);

  const body: unknown = await req.json();
  const input = setPermissionsSchema.parse(body);

  const moderator = await setModeratorPermissions(
    moderatorId,
    input.permissions,
    actor,
    getRequestMeta(req),
  );

  return ok({ moderator });
});

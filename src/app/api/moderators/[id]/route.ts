import type { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { objectIdSchema } from "@/lib/validations/common";
import { updateModeratorSchema } from "@/lib/validations/moderator.schema";
import { deleteModerator, updateModerator } from "@/services/moderators.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * PATCH /api/moderators/[id]
 *
 * Update a moderator's profile, password or blocked state.
 * Super Admin only (see the escalation note in /api/moderators).
 */
export const PATCH = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requireRole("super_admin");

  const { id } = await ctx.params;
  const moderatorId = objectIdSchema.parse(id);

  const body: unknown = await req.json();
  const input = updateModeratorSchema.parse(body);

  const moderator = await updateModerator(moderatorId, input, actor, getRequestMeta(req));

  return ok({ moderator });
});

/**
 * DELETE /api/moderators/[id]
 *
 * Permanently removes a moderator account. Super Admin only (same
 * escalation note as the other moderator writes). Customers and other
 * staff roles are never reachable — unknown or non-moderator ids answer 404.
 */
export const DELETE = withApiHandler(async (req: NextRequest, ctx: Ctx) => {
  const actor = await requireRole("super_admin");

  const { id } = await ctx.params;
  const moderatorId = objectIdSchema.parse(id);

  const result = await deleteModerator(moderatorId, actor, getRequestMeta(req));

  return ok(result);
});

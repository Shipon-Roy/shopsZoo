import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { markNotificationRead } from "@/services/notifications.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/account/notifications/[id]/read — mark one of the caller's
 * customer rows read.
 *
 * Phase 15. Session auth only. Scoped to the owner: another user's
 * (or an unknown) id answers 404, so the endpoint never confirms that
 * a foreign notification exists. Repeat clicks are idempotent.
 */
export const POST = withApiHandler(async (_req: Request, ctx: Ctx) => {
  const actor = await requireAuth();
  const { id } = idParamSchema.parse(await ctx.params);

  return ok({ notification: await markNotificationRead(actor.id, id) });
});

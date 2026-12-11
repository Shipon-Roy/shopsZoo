import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { idParamSchema } from "@/lib/validations/admin.schema";
import { ok } from "@/lib/utils/api-response";
import { markNotificationRead } from "@/services/notifications.service";

interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/notifications/[id]/read — mark one of the caller's rows read.
 *
 * Requires `notifications:view`. Scoped to the owner: another user's
 * (or an unknown) id answers 404, so the endpoint never confirms that
 * a foreign notification exists. Repeat clicks are idempotent.
 */
export const POST = withApiHandler(async (_req: Request, ctx: Ctx) => {
  const actor = await requirePermission("notifications", "view");
  const { id } = idParamSchema.parse(await ctx.params);

  return ok({ notification: await markNotificationRead(actor.id, id) });
});

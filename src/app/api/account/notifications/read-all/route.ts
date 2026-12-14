import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { markAllNotificationsRead } from "@/services/notifications.service";

/**
 * POST /api/account/notifications/read-all — mark the caller's whole
 * customer inbox read.
 *
 * Phase 15. Session auth only; only the signed-in user's own unread
 * rows are touched, and the response reports how many changed so the
 * UI can show an honest "nothing to do" state on a second click.
 */
export const POST = withApiHandler(async () => {
  const actor = await requireAuth();

  const updated = await markAllNotificationsRead(actor.id);

  return ok({ updated });
});

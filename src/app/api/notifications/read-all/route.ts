import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { markAllNotificationsRead } from "@/services/notifications.service";

/**
 * POST /api/notifications/read-all — mark the caller's whole inbox read.
 *
 * Requires `notifications:view`. Only the signed-in user's own unread
 * rows are touched; the response reports how many changed so the UI
 * can show an honest "nothing to do" state on a second click.
 */
export const POST = withApiHandler(async () => {
  const actor = await requirePermission("notifications", "view");

  const updated = await markAllNotificationsRead(actor.id);

  return ok({ updated });
});

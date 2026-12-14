import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { listNotificationsQuerySchema } from "@/lib/validations/notification.schema";
import { listNotifications, unreadCount } from "@/services/notifications.service";

/**
 * GET /api/account/notifications — the signed-in customer's own inbox.
 *
 * Phase 15: the read surface for `notifyUser()` rows. Auth is session
 * only (`requireAuth`) — the id always comes from the session, so
 * there is no parameter that could address somebody else's inbox, and
 * the service filters every query on that id. `?status=all|unread`
 * picks the view; `?page` / `?limit` paginate (strict — 400 on
 * garbage). The response carries the unread count so a client can
 * render a badge without a second request.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  const actor = await requireAuth();

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listNotificationsQuerySchema.parse(params);

  const [list, unread] = await Promise.all([
    listNotifications(actor.id, query),
    unreadCount(actor.id),
  ]);

  return ok({ ...list, unread });
});

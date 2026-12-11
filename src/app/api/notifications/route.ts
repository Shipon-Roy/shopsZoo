import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { okWithMeta } from "@/lib/utils/api-response";
import { listNotificationsQuerySchema } from "@/lib/validations/notification.schema";
import { listNotifications } from "@/services/notifications.service";

/**
 * GET /api/notifications — the signed-in staff member's own inbox.
 *
 * Requires `notifications:view`. `?status=all|unread` picks the view;
 * invalid params answer 400. Rows are always scoped to the caller by
 * the service — there is no way to read someone else's notifications.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  const actor = await requirePermission("notifications", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listNotificationsQuerySchema.parse(params);

  const { items, meta } = await listNotifications(actor.id, query);

  return okWithMeta(items, meta);
});

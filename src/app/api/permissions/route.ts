import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getPermissionCatalogGrouped } from "@/services/moderators.service";

/**
 * GET /api/permissions
 *
 * Permission catalog grouped by module — the data behind the moderator
 * permission-assignment checkboxes. Requires `moderators:view`; only the
 * Super Admin can actually write grants.
 */
export const GET = withApiHandler(async () => {
  await requirePermission("moderators", "view");

  const modules = await getPermissionCatalogGrouped();

  return ok({ modules });
});

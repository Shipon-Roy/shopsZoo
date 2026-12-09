import type { NextRequest } from "next/server";

import { requirePermission, requireRole } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { created, okWithMeta } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  createModeratorSchema,
  listModeratorsQuerySchema,
} from "@/lib/validations/moderator.schema";
import { createModerator, listModerators } from "@/services/moderators.service";

/**
 * GET /api/moderators
 *
 * List moderators with search / status filter / pagination.
 * Delegable: a moderator holding `moderators:view` may read this list.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("moderators", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listModeratorsQuerySchema.parse(params);

  const { items, meta } = await listModerators(query);

  return okWithMeta(items, meta);
});

/**
 * POST /api/moderators
 *
 * Create a moderator. **Super Admin only** — a moderator holding
 * `moderators:create` could otherwise mint an account with every permission
 * and escalate their own access.
 */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requireRole("super_admin");

  const body: unknown = await req.json();
  const input = createModeratorSchema.parse(body);

  const moderator = await createModerator(input, actor, getRequestMeta(req));

  return created(moderator);
});

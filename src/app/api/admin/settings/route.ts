import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { updateSettingsSchema } from "@/lib/validations/settings.schema";
import { getStoreSettings, updateStoreSettings } from "@/services/settings.service";

/**
 * GET /api/admin/settings — current store settings (settings:view).
 * PATCH /api/admin/settings — partial update with audit log (settings:update).
 */
export const GET = withApiHandler(async () => {
  await requirePermission("settings", "view");

  return ok({ settings: await getStoreSettings() });
});

export const PATCH = withApiHandler(async (req: NextRequest) => {
  const actor = await requirePermission("settings", "update");

  const body: unknown = await req.json();
  const input = updateSettingsSchema.parse(body);

  const settings = await updateStoreSettings(input, actor, getRequestMeta(req));

  return ok({ settings });
});

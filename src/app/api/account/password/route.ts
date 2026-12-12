import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { ok } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import { changePasswordSchema } from "@/lib/validations/account.schema";
import { changePassword } from "@/services/account.service";

/**
 * POST /api/account/password — change the caller's own password.
 *
 * The body carries the *current* password plus the new one; the service
 * re-verifies the current hash before writing (400 when it is wrong)
 * and the new value goes through the shared password policy. Nothing
 * about the password is ever logged.
 */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requireAuth();

  const body: unknown = await req.json();
  const input = changePasswordSchema.parse(body);

  await changePassword(actor.id, input, actor, getRequestMeta(req));

  return ok({ changed: true });
});

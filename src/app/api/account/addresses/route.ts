import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { created, ok } from "@/lib/utils/api-response";
import { addressSchema } from "@/lib/validations/account.schema";
import { addAddress, listAddresses } from "@/services/account.service";

/**
 * GET /api/account/addresses — the caller's address book (default first).
 * POST /api/account/addresses — save a new address (cap: 10, 409 above).
 *
 * The account id always comes from the session; there is no way to read
 * or write another customer's book through these routes.
 */
export const GET = withApiHandler(async () => {
  const actor = await requireAuth();

  return ok(await listAddresses(actor.id));
});

export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requireAuth();

  const body: unknown = await req.json();
  const input = addressSchema.parse(body);

  const addresses = await addAddress(actor.id, input);

  return created({ addresses });
});

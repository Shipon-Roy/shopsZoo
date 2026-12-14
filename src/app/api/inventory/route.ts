import type { NextRequest } from "next/server";

import { requirePermission } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { created, okWithMeta } from "@/lib/utils/api-response";
import { getRequestMeta } from "@/lib/utils/request-meta";
import {
  adjustStockSchema,
  listInventoryQuerySchema,
} from "@/lib/validations/inventory.schema";
import { adjustStock, listMovements } from "@/services/inventory.service";

/**
 * GET /api/inventory — the movements ledger (Phase 14 — §17):
 * `?product=&type=&from=&to=&page=&limit=`, newest first.
 *
 * Delegable under the existing `products:view` key — the ledger
 * explains stock, it is not a new permission surface, and the
 * 43-key catalog stays untouched.
 */
export const GET = withApiHandler(async (req: NextRequest) => {
  await requirePermission("products", "view");

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const query = listInventoryQuerySchema.parse(params);

  const { items, meta } = await listMovements(query);

  return okWithMeta(items, meta);
});

/**
 * POST /api/inventory — manual stock correction (type `adjustment`).
 * Requires `products:update`; the body never carries the new value,
 * only the signed delta and a reason — the server recomputes and
 * guards against a pool going below zero.
 */
export const POST = withApiHandler(async (req: NextRequest) => {
  const actor = await requirePermission("products", "update");

  const body: unknown = await req.json();
  const input = adjustStockSchema.parse(body);

  const result = await adjustStock(input, actor, getRequestMeta(req));

  return created(result);
});

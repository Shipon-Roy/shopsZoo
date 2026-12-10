import type { NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth/guards";
import { withApiHandler } from "@/lib/errors/handler";
import { BadRequestError } from "@/lib/errors/api-error";
import { created, okWithMeta } from "@/lib/utils/api-response";
import {
  createOrderSchema,
  listMyOrdersQuerySchema,
} from "@/lib/validations/order.schema";
import { listCustomerOrders, placeOrder } from "@/services/orders.service";

/**
 * `GET /api/orders` — the signed-in customer's order history.
 * `POST /api/orders` — place an order from the cart (COD).
 *
 * The POST body carries a shipping address and a declared payment
 * method only: prices, quantities and totals are all derived from the
 * server-side cart + live catalogue inside `placeOrder()`.
 */

export const GET = withApiHandler(async (req: NextRequest) => {
  const user = await requireAuth();

  const params = Object.fromEntries(req.nextUrl.searchParams.entries());
  const parsed = listMyOrdersQuerySchema.safeParse(params);
  if (!parsed.success) {
    throw new BadRequestError("Invalid query parameters", parsed.error.issues);
  }

  const { items, meta } = await listCustomerOrders(user.id, parsed.data);
  return okWithMeta(items, meta);
});

export const POST = withApiHandler(async (req: NextRequest) => {
  const user = await requireAuth();

  const input = createOrderSchema.parse(await req.json());
  const order = await placeOrder(user, input, {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
    userAgent: req.headers.get("user-agent") ?? undefined,
  });

  return created(order);
});

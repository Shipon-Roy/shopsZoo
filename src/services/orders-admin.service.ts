import { Types } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { canTransition, nextStatuses } from "@/lib/orders/status";
import type { OrderStatus } from "@/config/constants";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { Order } from "@/models/Order";
import { User } from "@/models/User";
import type { PaginationMeta } from "@/types/api";
import type {
  ListOrdersQuery,
  SetOrderStatusInput,
} from "@/lib/validations/order.schema";

import { recordActivity } from "./activity-log.service";
import { notifyStaff, notifyUser, type NotificationType } from "./notifications.service";
import { voidSettlementOnOrderEnd } from "./settlements.service";
import {
  restockOrderItems,
  toDetail,
  toSummary,
  type OrderDetailView,
  type OrderSummaryView,
} from "./orders.service";

/**
 * Admin order operations (Phase 4-style service layer for Phase 5).
 *
 * Permissions are checked by the route (`orders:view` to read,
 * `orders:update_status` to move an order, `orders:cancel` for the
 * `cancelled` target) — this module enforces the *state machine*:
 * transitions come from `src/lib/orders/status.ts`, and the write is a
 * conditional update (`status: <the one we read>`), so two moderators
 * clicking at once can never both win or skip a step.
 */

export interface AdminOrderSummaryView extends OrderSummaryView {
  /** Delivery contact from the order snapshot (always present). */
  customerName: string;
  /** Account email — populated from the user record. */
  customerEmail: string;
  city: string;
}

export interface AdminOrderDetailView extends OrderDetailView {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
}

export interface AdminOrderListResult {
  items: AdminOrderSummaryView[];
  meta: PaginationMeta;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface OrderDoc {
  _id: { toString(): string };
  user: { toString(): string };
  orderNumber: string;
  status: string;
  paymentMethod: string;
  total: number;
  items: { length: number }[];
  placedAt: Date;
  shippingAddress: { fullName: string; city: string; phone: string };
}

/** Batch-loads the account email for a page of orders (one query). */
async function loadEmails(docs: OrderDoc[]): Promise<Map<string, string>> {
  const userIds = [...new Set(docs.map((doc) => doc.user.toString()))];
  if (userIds.length === 0) return new Map();

  const users = await User.find({ _id: { $in: userIds } })
    .select("email")
    .lean();

  return new Map(users.map((user) => [user._id.toString(), user.email]));
}

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

/**
 * Paginated admin list with `q` (order number / customer name / account
 * email) and `status` filters, newest first.
 */
export async function listOrdersAdmin(
  query: ListOrdersQuery,
): Promise<AdminOrderListResult> {
  await connectDB();

  const filter: Record<string, unknown> = {};
  if (query.status !== "all") {
    filter.status = query.status;
  }

  if (query.q) {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    // Account emails need a pre-lookup: orders only store the user ref.
    const users = await User.find({ email: pattern }).select("_id").lean();
    const clauses: Record<string, unknown>[] = [
      { orderNumber: pattern },
      { "shippingAddress.fullName": pattern },
    ];
    if (users.length > 0) {
      clauses.push({ user: { $in: users.map((user) => user._id) } });
    }
    filter.$or = clauses;
  }

  const [docs, total] = await Promise.all([
    Order.find(filter)
      .sort({ placedAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  const emails = await loadEmails(docs as unknown as OrderDoc[]);

  return {
    items: (docs as unknown as OrderDoc[]).map((doc) => ({
      ...toSummary(doc),
      customerName: doc.shippingAddress.fullName,
      customerEmail: emails.get(doc.user.toString()) ?? "",
      city: doc.shippingAddress.city,
    })),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/* ------------------------------------------------------------------ */
/* Detail                                                              */
/* ------------------------------------------------------------------ */

/** One order for the dashboard, with the buyer's account contact. */
export async function getOrderAdmin(orderId: string): Promise<AdminOrderDetailView> {
  await connectDB();

  const doc = await Order.findById(orderId).lean();
  if (!doc) throw new NotFoundError("Order");

  const user = await User.findById(doc.user).select("email").lean();

  const detail = await toDetail(doc);
  return {
    ...detail,
    customerName: doc.shippingAddress.fullName,
    customerEmail: user?.email ?? "",
    customerPhone: doc.shippingAddress.phone,
  };
}

/* ------------------------------------------------------------------ */
/* Status transition                                                    */
/* ------------------------------------------------------------------ */

/**
 * Moves an order to its next status.
 *
 * @throws BadRequestError on an illegal jump (including no-op changes),
 *         with the currently-allowed targets in `details`.
 * @throws ConflictError when a concurrent update changed the status
 *         between our read and our write (conditional update lost).
 */
export async function updateOrderStatus(
  orderId: string,
  input: SetOrderStatusInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<AdminOrderDetailView> {
  await connectDB();

  const order = await Order.findById(orderId).lean();
  if (!order) throw new NotFoundError("Order");

  const from = order.status as OrderStatus;
  const to = input.status;

  if (from === to) {
    throw new BadRequestError(`Order is already "${to}"`);
  }

  if (!canTransition(from, to)) {
    throw new BadRequestError(
      `Cannot change order status from "${from}" to "${to}"`,
      { allowed: nextStatuses(from) },
    );
  }

  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    // Conditional write: only applies if the status is still what we
    // read — otherwise someone else transitioned it first.
    { _id: orderId, status: from },
    {
      $set: { status: to },
      $push: {
        statusHistory: {
          status: to,
          at: now,
          by: new Types.ObjectId(actor.id),
          byName: actor.name,
          note: input.note,
        },
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new ConflictError(
      "The order status changed while you were updating it — reload and try again",
    );
  }

  // Cancelling or returning puts the units back (Phase 14: `returned`
  // is the delivered → returned staff decision — same stock effect,
  // different ledger reason).
  if (to === "cancelled" || to === "returned") {
    await restockOrderItems(updated.items, {
      reason:
        to === "cancelled"
          ? `Order ${updated.orderNumber} cancelled by staff`
          : `Order ${updated.orderNumber} returned`,
      order: updated._id.toString(),
      orderNumber: updated.orderNumber,
    });

    // Phase 16 — §7: the same order end also voids its COD settlement
    // (nothing left to collect or remit). Best-effort: the order move
    // above is history; a missed void stays visible in the list for
    // staff to clear by hand.
    await voidSettlementOnOrderEnd({
      orderId: updated._id.toString(),
      orderNumber: updated.orderNumber,
      reason:
        to === "cancelled"
          ? `Order ${updated.orderNumber} cancelled by staff`
          : `Order ${updated.orderNumber} returned`,
      byName: actor.name,
      by: actor.id,
    });
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "status_changed",
    module: "orders",
    targetId: updated._id.toString(),
    targetModel: "Order",
    description: `Order ${updated.orderNumber}: ${from} → ${to}`,
    metadata: { from, to, note: input.note },
    ...meta,
  });

  if (to === "cancelled") {
    await notifyStaff({
      type: "order_cancelled",
      title: `Order ${updated.orderNumber} cancelled`,
      body: `Cancelled by staff (${actor.name}).`,
      link: `/dashboard/orders/${updated._id}`,
      metadata: {
        orderId: updated._id.toString(),
        orderNumber: updated.orderNumber,
        by: "staff",
      },
    });
  }

  if (to === "returned") {
    await notifyStaff({
      type: "order_returned",
      title: `Order ${updated.orderNumber} returned`,
      body: `Marked returned by ${actor.name} — the units are back in stock.`,
      link: `/dashboard/orders/${updated._id}`,
      metadata: {
        orderId: updated._id.toString(),
        orderNumber: updated.orderNumber,
        by: actor.name,
      },
    });
  }

  // Phase 15: every status move also lands in the customer's own
  // inbox, with a storefront link (customers have no dashboard).
  // `pending` is only ever a starting state (no legal transition into
  // it), so the map covers all reachable targets.
  const CUSTOMER_STATUS: Partial<
    Record<OrderStatus, { type: NotificationType; title: string; body: string }>
  > = {
    confirmed: {
      type: "order_confirmed",
      title: "Order confirmed",
      body: `We've confirmed your order ${updated.orderNumber} and are preparing it.`,
    },
    processing: {
      type: "order_processing",
      title: "Order being prepared",
      body: `Your order ${updated.orderNumber} is being packed.`,
    },
    shipped: {
      type: "order_shipped",
      title: "Order shipped",
      body: `Your order ${updated.orderNumber} is on its way to you.`,
    },
    delivered: {
      type: "order_delivered",
      title: "Order delivered",
      body: `Your order ${updated.orderNumber} was delivered. We hope you enjoy it!`,
    },
    cancelled: {
      type: "order_cancelled",
      title: "Order cancelled",
      body: `Your order ${updated.orderNumber} was cancelled${
        input.note ? `: ${input.note}` : "."
      } No cash will be collected.`,
    },
    returned: {
      type: "order_returned",
      title: "Order returned",
      body: `Your order ${updated.orderNumber} was marked returned${
        input.note ? `: ${input.note}` : "."
      } The units are back with us.`,
    },
  };

  const customerNote = CUSTOMER_STATUS[to];
  if (customerNote) {
    // notifyUser never throws — a notification hiccup must not fail a
    // committed status change.
    await notifyUser(updated.user.toString(), {
      type: customerNote.type,
      title: customerNote.title,
      body: customerNote.body,
      link: `/orders/${updated.orderNumber}`,
      metadata: {
        orderId: updated._id.toString(),
        orderNumber: updated.orderNumber,
        from,
        to,
      },
    });
  }

  return getOrderAdmin(orderId);
}

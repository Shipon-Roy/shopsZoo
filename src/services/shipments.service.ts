import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { getCourier } from "@/lib/couriers";
import type { ShipmentStatus } from "@/config/constants";
import {
  canTransitionShipment,
  nextShipmentStatuses,
} from "@/lib/shipments/status";
import type {
  CreateShipmentInput,
  ListShipmentsQuery,
  SetShipmentStatusInput,
} from "@/lib/validations/shipment.schema";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { AuthContext } from "@/lib/auth/guards";
import { Order } from "@/models/Order";
import { Shipment, type ShipmentSchemaType } from "@/models/Shipment";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";
import { isProviderEnabled } from "./courier-providers.service";
import { notifyStaff } from "./notifications.service";
import { settleOnDelivery } from "./settlements.service";
import { CodSettlement } from "@/models/CodSettlement";

/**
 * Shipment operations (Phase 7).
 *
 * Permissions are checked by the route (`orders:create_shipment` to
 * book, `courier:view` to read the queue, `courier:manage_delivery` to
 * move one) — this module owns the rules: booking state preconditions,
 * one-shipment-per-order, the courier state machine and the
 * conditional-update race. Every change appends an activity-log row.
 *
 * The shipment and order state machines stay independent on purpose:
 * a shipment records what the courier did, an order records what the
 * store confirmed — nothing advances one implicitly from the other.
 */

export interface ShipmentStatusEntryView {
  status: string;
  at: Date;
  byName?: string;
  note?: string;
}

export interface ShipmentView {
  id: string;
  courier: string;
  trackingNumber: string;
  status: string;
  bookedAt: Date;
  deliveredAt?: Date;
  statusHistory: ShipmentStatusEntryView[];
}

/** Queue row — adds the linked order for context. */
export interface ShipmentSummaryView extends ShipmentView {
  order: { id: string; orderNumber: string; status: string };
}

export interface ShipmentListResult {
  items: ShipmentSummaryView[];
  meta: PaginationMeta;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toView(doc: ShipmentSchemaType): ShipmentView {
  return {
    id: doc._id.toString(),
    courier: doc.courier,
    trackingNumber: doc.trackingNumber,
    status: doc.status,
    bookedAt: doc.bookedAt,
    ...(doc.deliveredAt ? { deliveredAt: doc.deliveredAt } : {}),
    statusHistory: doc.statusHistory.map((entry) => ({
      status: entry.status,
      at: entry.at,
      ...(entry.byName ? { byName: entry.byName } : {}),
      ...(entry.note ? { note: entry.note } : {}),
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Booking                                                             */
/* ------------------------------------------------------------------ */

/**
 * Books a courier shipment for an order through its adapter.
 *
 * @throws NotFoundError for an unknown order.
 * @throws BadRequestError when the order is still `pending` (confirm
 *         first) or already terminal (`delivered` / `cancelled`), or
 *         when the courier adapter is unavailable.
 * @throws ConflictError when the order already has a shipment —
 *         including the lost race where someone else booked between
 *         our check and our insert (unique `order` index).
 */
export async function bookShipment(
  orderId: string,
  input: CreateShipmentInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<ShipmentView> {
  await connectDB();

  const order = await Order.findById(orderId).lean();
  if (!order) throw new NotFoundError("Order");

  if (order.status === "pending") {
    throw new BadRequestError(
      "Confirm the order before booking a shipment",
    );
  }
  if (order.status === "delivered" || order.status === "cancelled") {
    throw new BadRequestError(
      `Cannot book a shipment for a ${order.status} order`,
    );
  }

  const existing = await Shipment.findOne({ order: orderId })
    .select("_id")
    .lean();
  if (existing) {
    throw new ConflictError("This order already has a shipment");
  }

  const adapter = getCourier(input.courier);
  if (!adapter.isAvailable()) {
    throw new BadRequestError(`Courier "${adapter.id}" is not available`);
  }
  // Second gate: the staff switch in `courier_providers` (Phase 16).
  if (!(await isProviderEnabled(adapter.id))) {
    throw new BadRequestError(`Courier "${adapter.id}" is disabled`);
  }

  const address = [
    order.shippingAddress.addressLine1,
    order.shippingAddress.city,
  ]
    .filter(Boolean)
    .join(", ");

  const booked = await adapter.book({
    orderNumber: order.orderNumber,
    recipientName: order.shippingAddress.fullName,
    recipientPhone: order.shippingAddress.phone,
    address,
    // COD collects the full order total on delivery (the only method
    // today); a future prepaid method would send 0 here.
    codAmount: order.paymentMethod === "cod" ? order.total : 0,
  });

  const now = new Date();
  let shipment: ShipmentSchemaType;
  try {
    shipment = await Shipment.create({
      order: orderId,
      courier: adapter.id,
      trackingNumber: booked.trackingNumber,
      status: "booked",
      statusHistory: [
        { status: "booked", at: now, by: actor.id, byName: actor.name },
      ],
      bookedAt: now,
    });
  } catch (error) {
    // Lost race: the unique `order` index rejected the second booking.
    if ((error as { code?: number }).code === 11000) {
      throw new ConflictError("This order already has a shipment");
    }
    throw error;
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "created",
    module: "courier",
    targetId: shipment._id.toString(),
    targetModel: "Shipment",
    description: `Booked ${adapter.label} shipment ${booked.trackingNumber} for order ${order.orderNumber}`,
    metadata: {
      orderNumber: order.orderNumber,
      courier: adapter.id,
      trackingNumber: booked.trackingNumber,
    },
    ...meta,
  });

  // Phase 16 — §7: a COD shipment opens a settlement record, so the
  // cash the courier will collect is tracked from the first moment
  // instead of inferred later from the order status. Best-effort with
  // a loud log: the booking above already happened (possibly with an
  // external provider) and must not roll back — an open gap stays
  // visible as `unrecorded` in the COD report rather than silent.
  if (order.paymentMethod === "cod") {
    try {
      await CodSettlement.updateOne(
        { order: orderId },
        {
          $setOnInsert: {
            order: orderId,
            shipment: shipment._id,
            orderNumber: order.orderNumber,
            amount: order.total,
            status: "open",
            history: [
              {
                status: "open",
                at: now,
                by: actor.id,
                byName: actor.name,
                note: `Shipment ${booked.trackingNumber} booked`,
              },
            ],
          },
        },
        { upsert: true },
      );
    } catch (error) {
      console.error(
        "[settlements] Failed to open COD settlement:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  return toView(shipment);
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** The order's shipment, or `null` when none was booked yet. */
export async function getShipmentByOrder(
  orderId: string,
): Promise<ShipmentView | null> {
  await connectDB();

  const doc = await Shipment.findOne({ order: orderId }).lean();
  return doc ? toView(doc as ShipmentSchemaType) : null;
}

/** One shipment for the dashboard. @throws NotFoundError when unknown. */
export async function getShipmentById(
  shipmentId: string,
): Promise<ShipmentView> {
  await connectDB();

  const doc = await Shipment.findById(shipmentId).lean();
  if (!doc) throw new NotFoundError("Shipment");

  return toView(doc as ShipmentSchemaType);
}

/* ------------------------------------------------------------------ */
/* Public tracking (Phase 16 — §7)                                     */
/* ------------------------------------------------------------------ */

/** Timeline entry as the public sees it: when, never who or why. */
export interface PublicTrackingEntry {
  status: string;
  at: Date;
}

/**
 * The public tracking view — deliberately the *minimum* that answers
 * "where is my package": courier, current status, timeline timestamps
 * and the two bookend dates.
 *
 * Never exposed here, even though the document has them: the shipment
 * id and order linkage (a tracking number must not become an order
 * lookup), `byName` (staff display names) and `note` (internal
 * courier remarks).
 */
export interface PublicTrackingView {
  trackingNumber: string;
  courier: string;
  status: string;
  bookedAt: Date;
  deliveredAt?: Date;
  statusHistory: PublicTrackingEntry[];
}

/**
 * Resolves a tracking number for the public endpoint — no session, no
 * permission: possession of the number *is* the credential, exactly
 * like a courier's own tracking page.
 *
 * Exact match on the unique `trackingNumber` index; an unknown number
 * answers 404 with the same shape as any other missing resource.
 */
export async function getPublicTracking(
  trackingNumber: string,
): Promise<PublicTrackingView> {
  await connectDB();

  const doc = await Shipment.findOne({ trackingNumber })
    .select(
      "trackingNumber courier status bookedAt deliveredAt statusHistory.status statusHistory.at",
    )
    .lean();
  if (!doc) throw new NotFoundError("Tracking number");

  return {
    trackingNumber: doc.trackingNumber,
    courier: doc.courier,
    status: doc.status,
    bookedAt: doc.bookedAt,
    ...(doc.deliveredAt ? { deliveredAt: doc.deliveredAt } : {}),
    statusHistory: doc.statusHistory.map((entry) => ({
      status: entry.status,
      at: entry.at,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Queue list                                                          */
/* ------------------------------------------------------------------ */

/**
 * Paginated shipment queue with `q` (tracking number, courier, order
 * number) and `status` filters, newest booked first.
 */
export async function listShipments(
  query: ListShipmentsQuery,
): Promise<ShipmentListResult> {
  await connectDB();

  const filter: Record<string, unknown> = {};
  if (query.status !== "all") {
    filter.status = query.status;
  }

  if (query.q) {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    // Order numbers live on the Order side — pre-lookup their ids.
    const orders = await Order.find({ orderNumber: pattern })
      .select("_id")
      .lean();

    const clauses: Record<string, unknown>[] = [
      { trackingNumber: pattern },
      { courier: pattern },
    ];
    if (orders.length > 0) {
      clauses.push({ order: { $in: orders.map((order) => order._id) } });
    }
    filter.$or = clauses;
  }

  const [docs, total] = await Promise.all([
    Shipment.find(filter)
      .sort({ bookedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Shipment.countDocuments(filter),
  ]);

  const shipmentDocs = docs as unknown as ShipmentSchemaType[];
  const orderIds = [...new Set(shipmentDocs.map((doc) => doc.order.toString()))];
  const orders =
    orderIds.length > 0
      ? await Order.find({ _id: { $in: orderIds } })
          .select("orderNumber status")
          .lean()
      : [];
  const orderLabels = new Map(
    orders.map((order) => [
      order._id.toString(),
      {
        id: order._id.toString(),
        orderNumber: order.orderNumber,
        status: order.status,
      },
    ]),
  );

  return {
    items: shipmentDocs.map((doc) => ({
      ...toView(doc),
      order: orderLabels.get(doc.order.toString()) ?? {
        id: doc.order.toString(),
        orderNumber: "Unknown",
        status: "unknown",
      },
    })),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/* ------------------------------------------------------------------ */
/* Status transition                                                   */
/* ------------------------------------------------------------------ */

/**
 * Moves a shipment through its courier lifecycle.
 *
 * @throws BadRequestError on a no-op (already at the target) or an
 *         illegal jump, with the currently-allowed targets in `details`.
 * @throws ConflictError when a concurrent update changed the status
 *         between our read and our write (conditional update lost).
 */
export async function updateShipmentStatus(
  shipmentId: string,
  input: SetShipmentStatusInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<ShipmentView> {
  await connectDB();

  const shipment = await Shipment.findById(shipmentId)
    .select("_id status order trackingNumber")
    .lean();
  if (!shipment) throw new NotFoundError("Shipment");

  const from = shipment.status;
  const to = input.status;

  if (from === to) {
    throw new BadRequestError(`Shipment is already "${to}"`);
  }

  if (!canTransitionShipment(from as ShipmentStatus, to)) {
    throw new BadRequestError(
      `Cannot change shipment status from "${from}" to "${to}"`,
      { allowed: nextShipmentStatuses(from as ShipmentStatus) },
    );
  }

  const now = new Date();
  const updated = await Shipment.findOneAndUpdate(
    // Conditional write: only applies if the status is still what we
    // read — otherwise someone else moved it first.
    { _id: shipmentId, status: from },
    {
      $set: {
        status: to,
        ...(to === "delivered" ? { deliveredAt: now } : {}),
      },
      $push: {
        statusHistory: {
          status: to,
          at: now,
          by: actor.id,
          byName: actor.name,
          ...(input.note ? { note: input.note } : {}),
        },
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new ConflictError(
      "The shipment status changed while you were updating it — reload and try again",
    );
  }

  const order = await Order.findById(shipment.order)
    .select("orderNumber")
    .lean();

  // Phase 16 — §7: delivering the shipment collects the COD the
  // courier now holds. Conditional on `open`, so a webhook that
  // reported the same delivery first cannot double-collect.
  if (to === "delivered") {
    await settleOnDelivery({
      orderId: shipment.order.toString(),
      shipmentId,
      byName: actor.name,
      by: actor.id,
      at: now,
      ...(input.note ? { note: `Delivered: ${input.note}` } : {}),
    });
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "status_changed",
    module: "courier",
    targetId: shipmentId,
    targetModel: "Shipment",
    description: `Shipment ${shipment.trackingNumber}: ${from} → ${to}`,
    metadata: {
      from,
      to,
      note: input.note,
      orderNumber: order?.orderNumber,
    },
    ...meta,
  });

  if (to === "failed") {
    await notifyStaff({
      type: "delivery_failed",
      title: order?.orderNumber
        ? `Delivery failed — ${order.orderNumber}`
        : "Delivery failed",
      body: `Shipment ${shipment.trackingNumber} could not be delivered${
        input.note ? `: ${input.note}` : "."
      }`,
      link: "/dashboard/shipments",
      metadata: {
        shipmentId,
        trackingNumber: shipment.trackingNumber,
        orderNumber: order?.orderNumber,
        note: input.note,
      },
    });
  }

  return toView(updated as unknown as ShipmentSchemaType);
}

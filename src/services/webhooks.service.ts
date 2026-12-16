import { createHash } from "node:crypto";
import type { Types } from "mongoose";

import {
  SHIPMENT_STATUSES,
  type WebhookEventStatus,
  type ShipmentStatus,
} from "@/config/constants";
import { getEnv } from "@/config/env";
import { hasCourier } from "@/lib/couriers";
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from "@/lib/errors/api-error";
import { connectDB } from "@/lib/db";
import { canTransitionShipment } from "@/lib/shipments/status";
import { verifyWebhookSignature } from "@/lib/webhooks/signature";
import type { ListWebhookEventsQuery } from "@/lib/validations/webhook.schema";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { PaginationMeta } from "@/types/api";
import { Order } from "@/models/Order";
import { Shipment } from "@/models/Shipment";
import { WebhookEvent } from "@/models/WebhookEvent";

import { notifyStaff } from "./notifications.service";
import { settleOnDelivery } from "./settlements.service";

/**
 * Courier webhook ingestion (Phase 16 — §7).
 *
 * `POST /api/webhooks/courier/[provider]` lands here. The pipeline,
 * in order — each step can only run if the one before it passed:
 *
 *  1. **provider** must exist in the adapter registry (404) and have
 *     `COURIER_WEBHOOK_SECRET` configured (401 — honest rejection:
 *     without a secret nobody, including a real provider, can be
 *     authenticated);
 *  2. **signature** — constant-time HMAC over the *raw* body plus the
 *     timestamp, checked before any database work (401);
 *  3. **claim** — the event is persisted (`received`) under a unique
 *     `(provider, eventId)` id: a redelivery of a finished event is
 *     acknowledged as a duplicate without re-running anything, while
 *     one stuck in `received`/`failed` is retried (crash recovery);
 *  4. **apply** — the event's type is mapped to a shipment status,
 *     the shipment is found *for this provider*, and the transition
 *     runs through the same state machine as the staff path with the
 *     same conditional update (the order machine is deliberately NOT
 *     touched — nothing advances one implicitly from the other);
 *  5. **finalize** — the claim row records `processed` or `ignored`
 *     (with the reason); an unexpected error records `failed` and
 *     answers 500 so the provider's retry can reprocess it.
 *
 * Every stored event is evidence: raw payload, no normalization, no
 * vocabulary guessing — unknown types are `ignored`, never guessed.
 */

const SIGNATURE_HEADER = "x-courier-signature";
const TIMESTAMP_HEADER = "x-courier-timestamp";
const EVENT_ID_HEADER = "x-courier-event-id";
const EVENT_TYPE_HEADER = "x-courier-event-type";

/** Minimal header access — satisfied by the web `Headers` of a Request. */
export interface WebhookHeaders {
  get(name: string): string | null;
}

export type WebhookOutcome = "processed" | "ignored" | "duplicate";

export interface WebhookProcessResult {
  outcome: WebhookOutcome;
  eventId: string;
  /** Why the event was ignored (absent for processed/duplicate). */
  reason?: string;
}

/** The signed JSON body — every field optional, none trusted unverified. */
interface WebhookBody {
  eventId?: unknown;
  type?: unknown;
  status?: unknown;
  trackingNumber?: unknown;
}

/* ------------------------------------------------------------------ */
/* Event vocabulary                                                    */
/* ------------------------------------------------------------------ */

/**
 * Aliases a provider may use for the failure state. Everything else
 * must be a literal `SHIPMENT_STATUSES` value (optionally prefixed
 * `shipment.`) — anything unrecognized is stored and `ignored`.
 */
const STATUS_ALIASES: Record<string, ShipmentStatus> = {
  delivery_failed: "failed",
  "delivery-failed": "failed",
  failed_delivery: "failed",
  failure: "failed",
  undeliverable: "failed",
};

/** `"shipment.in_transit"` → `"in_transit"` (case-insensitive). */
function bareType(type: string): string {
  const key = type.trim().toLowerCase();
  return key.startsWith("shipment.") ? key.slice("shipment.".length) : key;
}

/** Events that carry the new status in a body field instead of the type. */
function isStatusChangeType(type: string): boolean {
  const suffix = bareType(type);
  return (
    suffix === "status" ||
    suffix === "status_change" ||
    suffix === "status_changed"
  );
}

function resolveTargetStatus(
  type: string,
  bodyStatus: string,
): ShipmentStatus | null {
  const raw = isStatusChangeType(type)
    ? bodyStatus.trim().toLowerCase()
    : bareType(type);
  if (!raw) return null;
  if ((SHIPMENT_STATUSES as readonly string[]).includes(raw)) {
    return raw as ShipmentStatus;
  }
  return STATUS_ALIASES[raw] ?? null;
}

function firstString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `getEnv()` throws on a broken env — a webhook problem must not. */
function webhookSecret(): string | undefined {
  try {
    return getEnv().COURIER_WEBHOOK_SECRET;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ */
/* Ingestion                                                           */
/* ------------------------------------------------------------------ */

interface ApplyResult {
  outcome: "processed" | "ignored";
  reason?: string;
  shipmentId?: Types.ObjectId;
}

export async function processCourierWebhook(
  provider: string,
  rawBody: string,
  headers: WebhookHeaders,
): Promise<WebhookProcessResult> {
  if (!hasCourier(provider)) throw new NotFoundError("Courier provider");

  const secret = webhookSecret();
  if (!secret) {
    console.warn(
      `[webhooks] Rejected ${provider} webhook: COURIER_WEBHOOK_SECRET is not set`,
    );
    throw new UnauthorizedError(
      `Webhooks are not configured for provider "${provider}"`,
    );
  }

  const signature = headers.get(SIGNATURE_HEADER) ?? "";
  const timestamp = headers.get(TIMESTAMP_HEADER) ?? "";
  if (!verifyWebhookSignature({ secret, timestamp, body: rawBody, signature })) {
    console.warn(`[webhooks] Rejected ${provider} webhook: invalid signature`);
    throw new UnauthorizedError("Invalid webhook signature");
  }

  await connectDB();

  // Parse AFTER verification (an unsigned body is not worth reading)
  // but BEFORE the claim, because the identity fields live in it.
  let body: WebhookBody | null = null;
  let bodyError: string | null = null;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as WebhookBody;
    } else {
      bodyError = "webhook body must be a JSON object";
    }
  } catch {
    bodyError = "webhook body is not valid JSON";
  }

  // Identity: the signed body wins, then the header, then a hash of
  // the exact bytes — even an anonymous body is deduplicable.
  const headerEventId = headers.get(EVENT_ID_HEADER)?.trim() || undefined;
  const headerEventType = headers.get(EVENT_TYPE_HEADER)?.trim() || undefined;
  const eventId = (
    firstString(body?.eventId) ??
    headerEventId ??
    `sha256:${createHash("sha256").update(rawBody).digest("hex")}`
  ).slice(0, 300);
  const type = (firstString(body?.type) ?? headerEventType ?? "").slice(
    0,
    200,
  );
  const trackingNumber = firstString(body?.trackingNumber)?.slice(0, 64);

  // Idempotency claim under the unique (provider, eventId) index.
  const existing = await WebhookEvent.findOne({ provider, eventId }).lean();
  let rowId: Types.ObjectId;

  if (existing) {
    // A finished event is acknowledged without re-running it — this is
    // what stops a retry-happy provider from looping.
    if (
      existing.status === "processed" ||
      existing.status === "ignored"
    ) {
      return { outcome: "duplicate", eventId };
    }
    // `received` (crashed or still in flight) and `failed` are retried.
    rowId = existing._id;
  } else {
    try {
      const created = await WebhookEvent.create({
        provider,
        eventId,
        type: type || "<unknown>",
        payload: body ?? rawBody,
        status: "received",
        receivedAt: new Date(),
        ...(trackingNumber ? { trackingNumber } : {}),
      });
      rowId = created._id;
    } catch (error) {
      // Lost the insert race: the other request owns the claim.
      if ((error as { code?: number }).code === 11000) {
        return { outcome: "duplicate", eventId };
      }
      throw error;
    }
  }

  const finalRowId = rowId;
  const markFailed = async (message: string): Promise<void> => {
    await WebhookEvent.updateOne(
      { _id: finalRowId },
      {
        $set: {
          status: "failed",
          error: message.slice(0, 1000),
          processedAt: new Date(),
        },
      },
    ).catch(() => undefined);
  };

  if (bodyError) {
    await markFailed(bodyError);
    throw new BadRequestError(bodyError);
  }

  try {
    const applied = await applyEvent({
      provider,
      eventId,
      type,
      trackingNumber,
      body: body as WebhookBody,
    });

    const processedAt = new Date();
    if (applied.outcome === "processed") {
      await WebhookEvent.updateOne(
        { _id: finalRowId },
        {
          $set: {
            status: "processed",
            shipment: applied.shipmentId,
            processedAt,
          },
          // A retry of a previously failed row must not keep the stale
          // error next to a successful outcome.
          $unset: { error: "" },
        },
      );
      return { outcome: "processed", eventId };
    }

    await WebhookEvent.updateOne(
      { _id: finalRowId },
      {
        $set: {
          status: "ignored",
          error: applied.reason,
          processedAt,
          ...(applied.shipmentId ? { shipment: applied.shipmentId } : {}),
        },
      },
    );
    return { outcome: "ignored", eventId, reason: applied.reason };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markFailed(message);
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Apply                                                               */
/* ------------------------------------------------------------------ */

async function applyEvent(input: {
  provider: string;
  eventId: string;
  type: string;
  trackingNumber?: string;
  body: WebhookBody;
}): Promise<ApplyResult> {
  const { provider, eventId, type, trackingNumber, body } = input;

  if (!type) return { outcome: "ignored", reason: "event has no type" };
  if (!trackingNumber) {
    return { outcome: "ignored", reason: "event has no trackingNumber" };
  }

  const bodyStatus = firstString(body.status) ?? "";
  const target = resolveTargetStatus(type, bodyStatus);
  if (!target) {
    return {
      outcome: "ignored",
      reason: isStatusChangeType(type) && !bodyStatus
        ? `event "${type}" carries no status field`
        : `unknown event type "${type}"`,
    };
  }

  // Shipments are matched *for this provider*: an event can only move
  // a shipment this provider actually booked.
  const shipment = await Shipment.findOne({
    trackingNumber,
    courier: provider,
  })
    .select("_id status order")
    .lean();
  if (!shipment) {
    return {
      outcome: "ignored",
      reason: `no ${provider} shipment for tracking number ${trackingNumber}`,
    };
  }

  const shipmentId = shipment._id;
  const from = shipment.status as ShipmentStatus;

  if (from === target) {
    return {
      outcome: "ignored",
      reason: `shipment already ${target}`,
      shipmentId,
    };
  }
  if (!canTransitionShipment(from, target)) {
    return {
      outcome: "ignored",
      reason: `cannot move shipment from ${from} to ${target}`,
      shipmentId,
    };
  }

  const now = new Date();
  // Same conditional update as the staff path: only applies if the
  // status is still what we read — a concurrent move wins and this
  // event becomes an honest no-op instead of a lost update.
  const updated = await Shipment.findOneAndUpdate(
    { _id: shipmentId, status: from },
    {
      $set: {
        status: target,
        ...(target === "delivered" ? { deliveredAt: now } : {}),
      },
      $push: {
        statusHistory: {
          status: target,
          at: now,
          byName: `${provider} webhook`,
          note: `Applied from ${provider} event ${eventId}`.slice(0, 500),
        },
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    return {
      outcome: "ignored",
      reason: "shipment status changed while processing",
      shipmentId,
    };
  }

  // Side effects mirror the staff transition. Both are best-effort
  // (they catch internally): the courier really did move the package —
  // a failed settlement write must not turn that into a 500 that makes
  // the provider replay an already-applied event.
  if (target === "delivered") {
    await settleOnDelivery({
      orderId: shipment.order.toString(),
      shipmentId: shipmentId.toString(),
      byName: `${provider} webhook`,
      at: now,
      note: `Delivered by ${provider} webhook`,
    });
  }

  if (target === "failed") {
    const order = await Order.findById(shipment.order)
      .select("orderNumber")
      .lean();
    await notifyStaff({
      type: "delivery_failed",
      title: order?.orderNumber
        ? `Delivery failed — ${order.orderNumber}`
        : "Delivery failed",
      body: `Shipment ${trackingNumber} was marked failed by the ${provider} courier webhook.`,
      link: "/dashboard/shipments",
      metadata: {
        shipmentId: shipmentId.toString(),
        trackingNumber,
        orderNumber: order?.orderNumber,
        provider,
      },
    });
  }

  return { outcome: "processed", shipmentId };
}

/* ------------------------------------------------------------------ */
/* Admin list                                                          */
/* ------------------------------------------------------------------ */

export interface WebhookEventView {
  id: string;
  provider: string;
  eventId: string;
  type: string;
  status: WebhookEventStatus;
  trackingNumber?: string;
  error?: string;
  receivedAt: Date;
  processedAt?: Date;
}

export interface WebhookEventListResult {
  items: WebhookEventView[];
  meta: PaginationMeta;
}

/**
 * Paginated raw-event list for the dashboard (`courier:view`), newest
 * first. The payload is intentionally not inlined — it can contain
 * recipient PII and megabytes of provider data; the row id is the
 * handle for deeper inspection in the database.
 */
export async function listWebhookEvents(
  query: ListWebhookEventsQuery,
): Promise<WebhookEventListResult> {
  await connectDB();

  const filter: Record<string, unknown> = {};
  if (query.status !== "all") filter.status = query.status;
  if (query.provider) filter.provider = query.provider;
  if (query.q) {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    filter.$or = [
      { eventId: pattern },
      { trackingNumber: pattern },
      { type: pattern },
      { provider: pattern },
    ];
  }

  const [docs, total] = await Promise.all([
    WebhookEvent.find(filter)
      .sort({ receivedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    WebhookEvent.countDocuments(filter),
  ]);

  return {
    items: docs.map((doc) => ({
      id: doc._id.toString(),
      provider: doc.provider,
      eventId: doc.eventId,
      type: doc.type,
      status: doc.status,
      ...(doc.trackingNumber ? { trackingNumber: doc.trackingNumber } : {}),
      ...(doc.error ? { error: doc.error } : {}),
      receivedAt: doc.receivedAt,
      ...(doc.processedAt ? { processedAt: doc.processedAt } : {}),
    })),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

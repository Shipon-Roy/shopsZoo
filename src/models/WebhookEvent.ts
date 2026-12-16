import { Schema, model, models, type Model, type Types } from "mongoose";

import { WEBHOOK_EVENT_STATUSES, type WebhookEventStatus } from "@/config/constants";

/**
 * Raw courier webhook event log (Phase 16 — §7).
 *
 * Every request that reaches `POST /api/webhooks/courier/[provider]`
 * is persisted **before** it is acted on, so nothing the provider sent
 * can be lost to a processing bug — and the unique `(provider,
 * eventId)` index makes redelivery idempotent: a duplicate insert is
 * acknowledged (200) without re-running the transition, which is what
 * keeps a retry-happy provider from looping.
 *
 * `status` records what we did with the event after the write:
 *  - `received`  — claimed and awaiting/undergoing processing (also
 *                  the crash-recovery state: a redelivery reprocesses
 *                  a row still stuck here);
 *  - `processed` — a shipment status transition was applied;
 *  - `ignored`   — stored but not actionable (unknown tracking
 *                   number, unknown event type, or a state the
 *                   shipment is already in);
 *  - `failed`    — processing hit an error; the raw row stays for
 *                   inspection and replay (a redelivery retries it).
 *
 * The row is append-only after insert: only `status`, `shipment`,
 * `error` and `processedAt` are filled in.
 *
 * The status vocabulary lives in `WEBHOOK_EVENT_STATUSES`
 * (`src/config/constants.ts`) so the admin list schema and this model
 * can never drift apart.
 */
export interface WebhookEventSchemaType {
  _id: Types.ObjectId;
  /** Courier registry key the event arrived on. */
  provider: string;
  /** Provider-supplied event id (or a body hash when it sent none). */
  eventId: string;
  /** Provider event type as received — no vocabulary guessing here. */
  type: string;
  /** The exact JSON body that was signed and posted. */
  payload: unknown;
  status: WebhookEventStatus;
  /** The shipment we matched, when the event was actionable. */
  shipment?: Types.ObjectId;
  trackingNumber?: string;
  error?: string;
  receivedAt: Date;
  processedAt?: Date;
}

const WebhookEventSchema = new Schema<WebhookEventSchemaType>(
  {
    provider: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    eventId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    type: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    payload: {
      type: Schema.Types.Mixed,
      required: true,
    },
    status: {
      type: String,
      required: true,
      enum: WEBHOOK_EVENT_STATUSES,
    },
    shipment: {
      type: Schema.Types.ObjectId,
      ref: "Shipment",
    },
    trackingNumber: {
      type: String,
      trim: true,
      maxlength: 64,
    },
    error: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    receivedAt: {
      type: Date,
      required: true,
    },
    processedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// Idempotency: one row per provider event, whatever the redelivery count.
WebhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
WebhookEventSchema.index({ receivedAt: -1 });
WebhookEventSchema.index({ status: 1, receivedAt: -1 });

export type WebhookEventDoc = WebhookEventSchemaType;

export const WebhookEvent: Model<WebhookEventSchemaType> =
  models.WebhookEvent ??
  model<WebhookEventSchemaType>("WebhookEvent", WebhookEventSchema);

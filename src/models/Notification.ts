import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

/**
 * In-app notification (Phase 8 staff fan-out; Phase 15 customer inbox).
 *
 * One document per recipient per event: when `notifyStaff()` fires,
 * every account holding `notifications:view` (plus every Super Admin)
 * gets their own row; `notifyUser()` writes exactly one row for the
 * customer the event belongs to. Read state is genuinely per-user.
 *
 * Notifications are only ever written from real server events (an
 * order landed, a review was moderated, stock ran low, ...) — there is
 * no marketing channel, no email and no push here.
 */
export const NOTIFICATION_TYPES = [
  "order_placed",
  "order_confirmed",
  "order_processing",
  "order_shipped",
  "order_delivered",
  "review_pending",
  "low_stock",
  "order_cancelled",
  "order_returned",
  "delivery_failed",
  "review_approved",
  "review_rejected",
] as const;

const NotificationSchema = new Schema(
  {
    recipient: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: {
      type: String,
      required: true,
      enum: NOTIFICATION_TYPES,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    body: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    /** Dashboard path the row links to (kept relative on purpose). */
    link: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    read: {
      type: Boolean,
      default: false,
    },
    /** Event-specific payload (ids, numbers) — never credentials. */
    metadata: {
      type: Schema.Types.Mixed,
    },
  },
  { timestamps: true },
);

// The inbox query: one recipient's rows, unread first, newest first.
NotificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });

export type NotificationSchemaType = InferSchemaType<typeof NotificationSchema>;

export const Notification: Model<NotificationSchemaType> =
  models.Notification ?? model<NotificationSchemaType>("Notification", NotificationSchema);

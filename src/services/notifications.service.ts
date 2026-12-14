import type { QueryFilter } from "mongoose";

import { connectDB } from "@/lib/db";
import { NotFoundError } from "@/lib/errors/api-error";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { PaginationMeta } from "@/types/api";
import {
  Notification,
  NOTIFICATION_TYPES,
  type NotificationSchemaType,
} from "@/models/Notification";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import type { ListNotificationsQuery } from "@/lib/validations/notification.schema";

/**
 * Staff + customer notifications (Phases 8 & 15).
 *
 * `notifyStaff()` is the single staff writer: it fans one event out to
 * every account that may see it (Super Admins and moderators holding
 * `notifications:view`), one document per recipient so read state stays
 * per-user. `notifyUser()` is the customer-facing twin: exactly one row
 * for the account the event belongs to. Like `recordActivity()`,
 * neither throws — a notification hiccup must not break the business
 * operation that triggered it.
 *
 * Reads are strictly per-owner: `listNotifications`,
 * `markNotificationRead` and `unreadCount` all filter on the viewer's
 * own id, and someone else's row is a 404 (not a 403 — you cannot even
 * learn that it exists). The same functions serve the staff dashboard
 * inbox and the customer `/account/notifications` inbox.
 */

/**
 * The event kinds an inbox row can carry — derived from the model's
 * enum (Phase 14: one source of truth, so adding a kind can no longer
 * update the schema and miss this union).
 */
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface NotifyStaffInput {
  type: NotificationType;
  title: string;
  body?: string;
  /**
   * Path the row links to — a dashboard path for staff notifications
   * (`/dashboard/orders/<id>`), a storefront path for customer ones
   * (`/orders/<orderNumber>`); customers have no dashboard.
   */
  link?: string;
  metadata?: Record<string, unknown>;
}

export interface NotificationRow {
  id: string;
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  read: boolean;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

export interface NotificationListResult {
  items: NotificationRow[];
  meta: PaginationMeta;
}

/** Everyone entitled to staff notifications, as id strings. */
async function staffRecipients(): Promise<string[]> {
  const superAdminRole = await Role.findOne({ key: "super_admin" })
    .select("_id")
    .lean();

  const filter = superAdminRole
    ? {
        $or: [
          { role: superAdminRole._id },
          // Mongo matches a literal against array membership.
          { permissions: "notifications:view" },
        ],
      }
    : { permissions: "notifications:view" };

  const users = await User.find(filter).select("_id").lean();
  return users.map((user) => user._id.toString());
}

function toRow(doc: NotificationLean): NotificationRow {
  return {
    id: doc._id.toString(),
    type: doc.type as NotificationType,
    title: doc.title,
    ...(doc.body ? { body: doc.body } : {}),
    ...(doc.link ? { link: doc.link } : {}),
    read: doc.read,
    ...(doc.metadata ? { metadata: doc.metadata as Record<string, unknown> } : {}),
    createdAt: doc.createdAt,
  };
}

/**
 * `InferSchemaType` omits `_id`, but every document has it at runtime —
 * lean() results are narrowed through this alias inside `toRow`.
 */
type NotificationLean = NotificationSchemaType & {
  _id: { toString(): string };
};

/**
 * Fans an event out to every entitled staff account.
 *
 * Fire-and-forget semantics: failures are logged server-side and never
 * rethrown, so callers can `await` it without a try/catch and the
 * committed business operation is never at risk.
 */
export async function notifyStaff(input: NotifyStaffInput): Promise<void> {
  try {
    await connectDB();

    const recipients = await staffRecipients();
    if (recipients.length === 0) return;

    await Notification.insertMany(
      recipients.map((recipient) => ({
        recipient,
        type: input.type,
        title: input.title,
        ...(input.body ? { body: input.body } : {}),
        ...(input.link ? { link: input.link } : {}),
        metadata: input.metadata ?? {},
        read: false,
      })),
    );
  } catch (error) {
    console.error(
      "[notifications] Failed to notify staff:",
      error instanceof Error ? error.message : error,
    );
  }
}

/**
 * Writes exactly one notification row for a single customer.
 *
 * Fire-and-forget semantics like `notifyStaff`: failures are logged
 * server-side and never rethrown. The `link` should be a storefront
 * path (customers have no dashboard) — `/orders/<orderNumber>`,
 * `/products/<slug>`, ... A row written for a since-deleted account is
 * harmless: every read is recipient-scoped, so it is simply never seen.
 */
export async function notifyUser(
  userId: string,
  input: NotifyStaffInput,
): Promise<void> {
  try {
    await connectDB();

    await Notification.create({
      recipient: userId,
      type: input.type,
      title: input.title,
      ...(input.body ? { body: input.body } : {}),
      ...(input.link ? { link: input.link } : {}),
      metadata: input.metadata ?? {},
      read: false,
    });
  } catch (error) {
    console.error(
      "[notifications] Failed to notify user:",
      error instanceof Error ? error.message : error,
    );
  }
}

/** The viewer's own inbox, newest first. */
export async function listNotifications(
  userId: string,
  query: ListNotificationsQuery,
): Promise<NotificationListResult> {
  await connectDB();

  const filter: QueryFilter<NotificationSchemaType> = { recipient: userId };
  if (query.status === "unread") filter.read = false;

  const [docs, total] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Notification.countDocuments(filter),
  ]);

  return {
    items: docs.map((doc) => toRow(doc as unknown as NotificationLean)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * Marks one of the viewer's notifications as read.
 *
 * Idempotent (already-read rows stay read and answer normally) and
 * scoped: a foreign or unknown id is a 404.
 */
export async function markNotificationRead(
  userId: string,
  id: string,
): Promise<NotificationRow> {
  await connectDB();

  const doc = await Notification.findOne({ _id: id, recipient: userId }).lean();
  if (!doc) throw new NotFoundError("Notification");

  if (!doc.read) {
    await Notification.updateOne(
      { _id: doc._id, recipient: userId },
      { $set: { read: true } },
    );
    doc.read = true;
  }

  return toRow(doc as unknown as NotificationLean);
}

/** Marks every unread row of the viewer's inbox as read. */
export async function markAllNotificationsRead(userId: string): Promise<number> {
  await connectDB();

  const result = await Notification.updateMany(
    { recipient: userId, read: false },
    { $set: { read: true } },
  );
  return result.modifiedCount;
}

/** Unread badge count for the sidebar — the viewer's inbox only. */
export async function unreadCount(userId: string): Promise<number> {
  await connectDB();
  return Notification.countDocuments({ recipient: userId, read: false });
}

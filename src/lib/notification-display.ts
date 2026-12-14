import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Package,
  PackageCheck,
  ShoppingCart,
  Star,
  ThumbsDown,
  ThumbsUp,
  Truck,
  Undo2,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { NotificationType } from "@/services/notifications.service";

/**
 * Shared presentation metadata for a notification row (Phase 15).
 *
 * Exhaustive over `NotificationType` — adding a kind to the model's
 * enum without a label/icon here is a compile error, so a row can
 * never fall through to a raw enum string in either inbox.
 *
 * `ICONS[type] ?? Bell` is still defensive at the call site: a row
 * written before this map grew (a deploy skew) renders as a bell
 * instead of crashing the page.
 */

export const NOTIFICATION_ICONS: Record<NotificationType, LucideIcon> = {
  order_placed: ShoppingCart,
  order_confirmed: CheckCircle2,
  order_processing: Package,
  order_shipped: Truck,
  order_delivered: PackageCheck,
  review_pending: Star,
  low_stock: AlertTriangle,
  order_cancelled: XCircle,
  order_returned: Undo2,
  delivery_failed: Truck,
  review_approved: ThumbsUp,
  review_rejected: ThumbsDown,
};

export const NOTIFICATION_LABELS: Record<NotificationType, string> = {
  order_placed: "Order",
  order_confirmed: "Confirmed",
  order_processing: "Processing",
  order_shipped: "Shipped",
  order_delivered: "Delivered",
  review_pending: "Review",
  low_stock: "Stock",
  order_cancelled: "Cancelled",
  order_returned: "Returned",
  delivery_failed: "Delivery",
  review_approved: "Approved",
  review_rejected: "Rejected",
};

/** Fallback icon for a row whose type this build does not know yet. */
export const NOTIFICATION_FALLBACK_ICON = Bell;

import { Badge } from "@/components/ui/badge";
import { ORDER_STATUSES, type OrderStatus } from "@/config/constants";

/**
 * Customer-facing order status chip (list rows, detail header).
 * Unknown statuses fall back to `pending` rather than rendering raw.
 */

const LABELS: Record<OrderStatus, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  processing: "Processing",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
};

const TONES: Record<OrderStatus, string> = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  confirmed: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  processing: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-400",
  shipped: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  delivered: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  cancelled: "bg-destructive/15 text-destructive",
  returned: "bg-rose-500/15 text-rose-700 dark:text-rose-400",
};

function normalize(status: string): OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(status)
    ? (status as OrderStatus)
    : "pending";
}

export function OrderStatusBadge({ status }: { status: string }) {
  const key = normalize(status);

  return (
    <Badge className={TONES[key]} data-status={key}>
      {LABELS[key]}
    </Badge>
  );
}

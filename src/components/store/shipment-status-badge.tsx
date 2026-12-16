import { Badge } from "@/components/ui/badge";
import { SHIPMENT_STATUSES, type ShipmentStatus } from "@/config/constants";

/**
 * Courier shipment status chip (order detail, shipment queue).
 * Unknown statuses fall back to `booked` rather than rendering raw.
 */

const LABELS: Record<ShipmentStatus, string> = {
  booked: "Booked",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  failed: "Delivery failed",
};

const TONES: Record<ShipmentStatus, string> = {
  booked: "bg-secondary text-secondary-foreground",
  in_transit: "bg-blue-500/15 text-blue-700 dark:text-blue-400",
  out_for_delivery: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  delivered: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  failed: "bg-destructive/15 text-destructive",
};

/** Human courier names for display (mirrors `SHIPMENT_COURIERS`). */
export const COURIER_LABELS: Record<string, string> = {
  manual: "In-house delivery",
  http: "HTTP courier API",
};

export function courierLabel(id: string): string {
  return COURIER_LABELS[id] ?? id;
}

function normalize(status: string): ShipmentStatus {
  return (SHIPMENT_STATUSES as readonly string[]).includes(status)
    ? (status as ShipmentStatus)
    : "booked";
}

export function ShipmentStatusBadge({ status }: { status: string }) {
  const key = normalize(status);

  return (
    <Badge className={TONES[key]} data-status={key}>
      {LABELS[key]}
    </Badge>
  );
}

/** Full label for one status (timeline rows, selects). */
export function shipmentStatusLabel(status: string): string {
  return LABELS[normalize(status)];
}

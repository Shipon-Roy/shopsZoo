import { Package } from "lucide-react";

import {
  ShipmentStatusBadge,
  courierLabel,
  shipmentStatusLabel,
} from "@/components/store/shipment-status-badge";
import type { ShipmentView } from "@/services/shipments.service";

/**
 * Delivery-tracking card on the customer's order page (Phase 7).
 *
 * Renders exactly what the courier record knows: carrier, tracking
 * number, current status and the status timeline. Orders without a
 * shipment say so honestly instead of showing a fake "in transit".
 */

export function ShipmentCard({ shipment }: { shipment: ShipmentView | null }) {
  if (!shipment) {
    return (
      <section className="rounded-lg border p-4" aria-labelledby="delivery-heading">
        <h2 id="delivery-heading" className="text-base font-semibold">
          Delivery tracking
        </h2>
        <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
          <Package className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          No shipment yet — the tracking number and courier status appear
          here once your order is dispatched.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-lg border p-4" aria-labelledby="delivery-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="delivery-heading" className="text-base font-semibold">
          Delivery tracking
        </h2>
        <ShipmentStatusBadge status={shipment.status} />
      </div>

      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Courier</dt>
          <dd className="font-medium">{courierLabel(shipment.courier)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Tracking number</dt>
          <dd className="font-mono text-xs font-medium">
            {shipment.trackingNumber}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Booked</dt>
          <dd>{new Date(shipment.bookedAt).toLocaleString("en-GB")}</dd>
        </div>
        {shipment.deliveredAt ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Delivered</dt>
            <dd className="text-emerald-700 dark:text-emerald-400">
              {new Date(shipment.deliveredAt).toLocaleString("en-GB")}
            </dd>
          </div>
        ) : null}
      </dl>

      <ol className="mt-4 divide-y border-t">
        {shipment.statusHistory.map((entry, index) => (
          <li
            key={`${entry.status}-${entry.at}-${index}`}
            className="flex flex-wrap items-center gap-2 py-2 text-sm"
          >
            <ShipmentStatusBadge status={entry.status} />
            <span className="text-muted-foreground">
              {new Date(entry.at).toLocaleString("en-GB")}
            </span>
            {index === shipment.statusHistory.length - 1 ? (
              <span className="sr-only">current stage</span>
            ) : null}
            {entry.note ? (
              <span className="w-full text-xs text-muted-foreground">
                “{entry.note}”
              </span>
            ) : null}
          </li>
        ))}
      </ol>

      {shipment.status === "failed" ? (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          Delivery failed — contact support and we&apos;ll reattempt or
          reschedule.
        </p>
      ) : shipment.status !== "delivered" ? (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          Current stage: {shipmentStatusLabel(shipment.status)}.
        </p>
      ) : null}
    </section>
  );
}

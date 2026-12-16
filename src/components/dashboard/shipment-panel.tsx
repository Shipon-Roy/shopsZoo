import { Truck } from "lucide-react";

import { ShipmentBookAction } from "@/components/dashboard/shipment-book-action";
import { ShipmentStatusControl } from "@/components/dashboard/shipment-status-control";
import {
  ShipmentStatusBadge,
  courierLabel,
} from "@/components/store/shipment-status-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { ShipmentStatus } from "@/config/constants";
import { getProviderStates } from "@/services/courier-providers.service";
import type { ShipmentView } from "@/services/shipments.service";

const BOOKABLE_ORDER_STATUSES = ["confirmed", "processing", "shipped"];

/**
 * Shipment panel on the dashboard order detail page (Phase 7).
 *
 * One of three honest states: an existing shipment (tracking number,
 * timeline + the moderation control gated by `courier:manage_delivery`),
 * a bookable order (the booking action gated by `orders:create_shipment`),
 * or an order that cannot carry a shipment at all (still `pending`, or
 * already terminal). The API enforces every rule regardless — the UI
 * only renders what the API would accept.
 */
export async function ShipmentPanel({
  orderId,
  orderStatus,
  shipment,
  canBook,
  canManage,
}: {
  orderId: string;
  orderStatus: string;
  shipment: ShipmentView | null;
  canBook: boolean;
  canManage: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Truck className="size-4" data-slot="icon" />
          Shipment
        </CardTitle>
        <CardDescription>
          Courier booking and tracking. Shipment moves are independent of
          the order status — advance both to keep the record honest.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {shipment ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-sm font-medium">
                {shipment.trackingNumber}
              </span>
              <ShipmentStatusBadge status={shipment.status} />
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Courier</dt>
              <dd className="font-medium">{courierLabel(shipment.courier)}</dd>
              <dt className="text-muted-foreground">Booked</dt>
              <dd>{new Date(shipment.bookedAt).toLocaleString("en-GB")}</dd>
              {shipment.deliveredAt ? (
                <>
                  <dt className="text-muted-foreground">Delivered</dt>
                  <dd className="text-emerald-700 dark:text-emerald-400">
                    {new Date(shipment.deliveredAt).toLocaleString("en-GB")}
                  </dd>
                </>
              ) : null}
            </dl>

            <ol className="divide-y border-t text-sm">
              {shipment.statusHistory.map((entry, index) => (
                <li
                  key={`${entry.status}-${entry.at}-${index}`}
                  className="flex flex-wrap items-center gap-2 py-2"
                >
                  <ShipmentStatusBadge status={entry.status} />
                  <span className="text-muted-foreground">
                    {new Date(entry.at).toLocaleString("en-GB")}
                  </span>
                  {entry.byName ? (
                    <span className="text-xs text-muted-foreground">
                      by {entry.byName}
                    </span>
                  ) : null}
                  {entry.note ? (
                    <span className="w-full text-xs text-muted-foreground">
                      “{entry.note}”
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>

            <ShipmentStatusControl
              shipmentId={shipment.id}
              // The enum on the stored document guarantees a known
              // status; the cast narrows `string` → `ShipmentStatus`.
              status={shipment.status as ShipmentStatus}
              canManage={canManage}
            />
          </>
        ) : orderStatus === "pending" ? (
          <p className="text-sm text-muted-foreground">
            Confirm the order before booking a shipment.
          </p>
        ) : BOOKABLE_ORDER_STATUSES.includes(orderStatus) ? (
          canBook ? (
            <ShipmentBookAction
              orderId={orderId}
              providers={await getProviderStates()}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Booking a shipment needs the orders:create_shipment
              permission.
            </p>
          )
        ) : (
          <p className="text-sm text-muted-foreground">
            No shipment can be booked for a {orderStatus} order.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

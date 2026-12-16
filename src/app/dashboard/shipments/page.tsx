import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { SettlementsCard } from "@/components/dashboard/settlements-card";
import { ShipmentStatusControl } from "@/components/dashboard/shipment-status-control";
import { WebhookEventsCard } from "@/components/dashboard/webhook-events-card";
import {
  ShipmentStatusBadge,
  courierLabel,
  shipmentStatusLabel,
} from "@/components/store/shipment-status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SHIPMENT_STATUSES, type ShipmentStatus } from "@/config/constants";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseShipmentsQuery } from "@/lib/validations/shipment.schema";
import { listShipments } from "@/services/shipments.service";

export const metadata = { title: "Shipments" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `/dashboard/shipments` — the courier queue for staff holding
 * `courier:view` (the sidebar link resolves here).
 *
 * Same shape as the other list pages: the page defers behind
 * Suspense, query params parse leniently, and a moderator without
 * the permission sees AccessDenied instead of data. Status buttons
 * render only with `courier:manage_delivery` — the API enforces the
 * permission and the state machine regardless. There is no separate
 * shipment detail page: "View" opens the linked order, whose
 * shipment panel is the single place a shipment is rendered.
 */
export default function ShipmentsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading shipments…</p>}>
      <ShipmentList searchParams={searchParams} />
    </Suspense>
  );
}

async function ShipmentList({ searchParams }: PageProps) {
  const access = await checkModuleAccess("courier", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="courier" action="view" />;
  }

  const { actor } = access;
  const canManage = hasPermission(
    actor.role,
    actor.permissions,
    "courier",
    "manage_delivery",
  );

  const rawParams = flattenSearchParams(await searchParams);
  const query = parseShipmentsQuery(rawParams);
  const { items, meta } = await listShipments(query);

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    status: query.status === "all" ? undefined : query.status,
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Shipments</h1>
        <p className="text-sm text-muted-foreground">
          {meta.total} shipment{meta.total === 1 ? "" : "s"} in this view. Booked
          from an order&apos;s detail page; advance them here as the courier
          reports progress.
        </p>
      </header>

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Tracking number, courier or order number"
          aria-label="Search shipments"
          className="lg:col-span-2"
        />
        <NativeSelect name="status" defaultValue={query.status} aria-label="Status">
          <option value="all">All statuses</option>
          {SHIPMENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {shipmentStatusLabel(status)}
            </option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="flex-1">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/shipments">Reset</Link>
          </Button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No shipments match this view</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Adjust the filters above — shipments appear here once an order is
            confirmed and booked for delivery.
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Tracking number</th>
                    <th className="px-4 py-2.5 font-medium">Courier</th>
                    <th className="px-4 py-2.5 font-medium">Order</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Booked</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3 font-mono text-xs font-medium">
                        {item.trackingNumber}
                      </td>
                      <td className="px-4 py-3">{courierLabel(item.courier)}</td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/dashboard/orders/${item.order.id}`}
                          className="hover:text-primary hover:underline"
                        >
                          {item.order.orderNumber}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <ShipmentStatusBadge status={item.status} />
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(item.bookedAt).toLocaleDateString("en-GB")}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {canManage ? (
                            <ShipmentStatusControl
                              shipmentId={item.id}
                              // The stored enum guarantees a known status;
                              // the cast narrows `string` → `ShipmentStatus`.
                              status={item.status as ShipmentStatus}
                              canManage={canManage}
                              showBadge={false}
                            />
                          ) : null}
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/dashboard/orders/${item.order.id}`}>
                              View
                            </Link>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <ListPagination
        meta={meta}
        basePath="/dashboard/shipments"
        params={filterParams}
      />

      {/* Phase 16 — §7: the settlement ledger and the raw webhook log
          live next to the queue they describe. Both are server
          components fetching their own slices; `settle` is their
          filter param and never collides with the shipment list's
          `status`/`q` above. */}
      <SettlementsCard
        settle={rawParams.settle ?? "all"}
        rawParams={rawParams}
        canManage={canManage}
      />
      <WebhookEventsCard />
    </div>
  );
}

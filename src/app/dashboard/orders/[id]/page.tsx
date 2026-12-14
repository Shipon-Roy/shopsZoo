import { ArrowLeft, Package, Printer } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { OrderStatusControl } from "@/components/dashboard/order-status-control";
import { ShipmentPanel } from "@/components/dashboard/shipment-panel";
import { OrderStatusBadge } from "@/components/store/order-status-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { OrderStatus } from "@/config/constants";
import { checkModuleAccess } from "@/lib/auth/guards";
import { NotFoundError } from "@/lib/errors/api-error";
import { hasPermission } from "@/lib/permissions";
import { formatPrice } from "@/lib/utils/format";
import { objectIdSchema } from "@/lib/validations/common";
import { getOrderAdmin } from "@/services/orders-admin.service";

export const metadata = { title: "Order detail" };

interface PageProps {
  params: Promise<{ id: string }>;
}

const PAYMENT_LABELS: Record<string, string> = {
  cod: "Cash on Delivery",
};

/**
 * `/dashboard/orders/[id]` — one order with the status control.
 *
 * Reading needs `orders:view`; the control additionally receives
 * `orders:update_status` / `orders:cancel` so the buttons match the
 * permissions the status API will enforce. An unknown id is a 404
 * (the service throws `NotFoundError`, mapped to `notFound()`).
 */
export default function OrderDetailPage({ params }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading order…</p>}>
      <OrderDetail params={params} />
    </Suspense>
  );
}

async function OrderDetail({ params }: PageProps) {
  const access = await checkModuleAccess("orders", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="orders" action="view" />;
  }

  const { actor } = access;
  const canUpdate = hasPermission(actor.role, actor.permissions, "orders", "update_status");
  const canCancel = hasPermission(actor.role, actor.permissions, "orders", "cancel");
  const canBook = hasPermission(actor.role, actor.permissions, "orders", "create_shipment");
  const canManage = hasPermission(actor.role, actor.permissions, "courier", "manage_delivery");

  const { id } = await params;
  // A malformed id is a 404, not a database cast error.
  if (!objectIdSchema.safeParse(id).success) notFound();

  let order;
  try {
    order = await getOrderAdmin(id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/dashboard/orders"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" data-slot="icon" />
          All orders
        </Link>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">{order.orderNumber}</h1>
            <OrderStatusBadge status={order.status} />
            <span className="text-sm text-muted-foreground">
              {new Date(order.placedAt).toLocaleString("en-GB")}
            </span>
          </div>
          <Link
            href={`/orders/${order.orderNumber}/invoice`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            <Printer className="size-4" data-slot="icon" />
            Invoice
          </Link>
        </div>

        <div className="mt-3">
          <OrderStatusControl
            orderId={order.id}
            // The schema enum guarantees a known status; the cast narrows
            // `string` → `OrderStatus` for the state machine.
            status={order.status as OrderStatus}
            canUpdate={canUpdate}
            canCancel={canCancel}
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {/* --- items --------------------------------------------- */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Items</CardTitle>
              <CardDescription>
                {order.itemCount} item{order.itemCount === 1 ? "" : "s"} · prices are
                the snapshots taken at placement.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Product</th>
                      <th className="px-4 py-2.5 text-right font-medium">Price</th>
                      <th className="px-4 py-2.5 text-center font-medium">Qty</th>
                      <th className="px-4 py-2.5 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.items.map((item) => (
                      <tr
                        key={`${item.product}-${item.name}`}
                        className="border-b last:border-0"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="size-9 shrink-0 overflow-hidden rounded-md bg-muted">
                              {item.image ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={item.image.url}
                                  alt=""
                                  className="size-full object-cover"
                                />
                              ) : (
                                <span className="flex size-full items-center justify-center text-muted-foreground">
                                  <Package className="size-4" />
                                </span>
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate font-medium">{item.name}</p>
                              <p className="truncate text-xs text-muted-foreground">
                                {item.variantLabel ? `${item.variantLabel} · ` : ""}
                                {item.slug}
                                {item.sku ? ` · ${item.sku}` : ""}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                          {formatPrice(item.price)}
                        </td>
                        <td className="px-4 py-3 text-center tabular-nums">{item.qty}</td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">
                          {formatPrice(item.price * item.qty)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* --- status history ------------------------------------- */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Status history</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="space-y-3">
                {order.statusHistory.map((entry, index) => (
                  <li
                    key={`${entry.status}-${entry.at}-${index}`}
                    className="flex flex-wrap items-center gap-3 text-sm"
                  >
                    <OrderStatusBadge status={entry.status} />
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
            </CardContent>
          </Card>

          {/* --- shipment ------------------------------------------- */}
          <ShipmentPanel
            orderId={order.id}
            orderStatus={order.status}
            shipment={order.shipment}
            canBook={canBook}
            canManage={canManage}
          />
        </div>

        {/* --- side cards ------------------------------------------- */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Subtotal</dt>
                  <dd className="tabular-nums">{formatPrice(order.subtotal)}</dd>
                </div>
                {order.discount > 0 ? (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <dt>
                      Discount{order.coupon ? ` (${order.coupon.code})` : ""}
                    </dt>
                    <dd className="tabular-nums">−{formatPrice(order.discount)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Shipping</dt>
                  <dd className="tabular-nums">
                    {order.shippingFee === 0 ? (
                      <span className="text-emerald-700 dark:text-emerald-400">Free</span>
                    ) : (
                      formatPrice(order.shippingFee)
                    )}
                  </dd>
                </div>
                <div className="flex justify-between border-t pt-2 text-base font-semibold">
                  <dt>Total</dt>
                  <dd className="tabular-nums">{formatPrice(order.total)}</dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Customer</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p className="font-medium">{order.customerName}</p>
              <p className="text-muted-foreground">{order.customerEmail}</p>
              <p className="text-muted-foreground">{order.customerPhone}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Shipping address</CardTitle>
            </CardHeader>
            <CardContent>
              <address className="space-y-0.5 text-sm not-italic text-muted-foreground">
                <span className="block font-medium text-foreground">
                  {order.shippingAddress.fullName}
                </span>
                <span className="block">{order.shippingAddress.addressLine1}</span>
                {order.shippingAddress.addressLine2 ? (
                  <span className="block">{order.shippingAddress.addressLine2}</span>
                ) : null}
                <span className="block">
                  {order.shippingAddress.city}
                  {order.shippingAddress.postalCode
                    ? ` – ${order.shippingAddress.postalCode}`
                    : ""}
                  , {order.shippingAddress.country}
                </span>
                <span className="block">{order.shippingAddress.phone}</span>
              </address>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Payment</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                {PAYMENT_LABELS[order.paymentMethod] ?? order.paymentMethod}
              </p>
              {order.note ? (
                <div className="border-t pt-3 text-muted-foreground">
                  <span className="block font-medium text-foreground">Customer note</span>
                  {order.note}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

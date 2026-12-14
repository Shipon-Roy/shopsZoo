import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Package, Printer } from "lucide-react";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";

import { CancelOrderButton } from "@/components/store/cancel-order-button";
import { OrderStatusBadge } from "@/components/store/order-status-badge";
import { PageSkeleton } from "@/components/store/skeletons";
import { ShipmentCard } from "@/components/store/shipment-card";
import { SignInPrompt } from "@/components/store/sign-in-prompt";
import { getSessionUser } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/errors/api-error";
import { formatPrice } from "@/lib/utils/format";
import { getCustomerOrderByNumber, type OrderDetailView } from "@/services/orders.service";

export const metadata: Metadata = {
  title: "Order details",
  description: "Details of your ShopsZoo order",
};

interface PageProps {
  params: Promise<{ orderNumber: string }>;
}

const PAYMENT_LABELS: Record<string, string> = {
  cod: "Cash on Delivery",
};

/**
 * `/orders/[orderNumber]` — order confirmation + detail.
 *
 * `params` is awaited inside the Suspense boundary so the shell stays
 * instant. Ownership is enforced inside the service: an order belonging
 * to someone else answers exactly like an unknown number (404), so this
 * page never leaks whether an order exists.
 */
export default function OrderDetailPage({ params }: PageProps) {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <Suspense fallback={<PageSkeleton />}>
        <OrderDetailSection params={params} />
      </Suspense>
    </div>
  );
}

async function OrderDetailSection({ params }: PageProps) {
  await connection();

  const { orderNumber } = await params;

  const user = await getSessionUser();
  if (!user) {
    return (
      <SignInPrompt
        title="your orders"
        next={`/orders/${orderNumber}`}
        description="Sign in to view this order."
      />
    );
  }

  let order: OrderDetailView;
  try {
    order = await getCustomerOrderByNumber(user.id, orderNumber);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <Link
            href="/orders"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            All orders
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">{order.orderNumber}</h1>
            <OrderStatusBadge status={order.status} />
          </div>
          <p className="text-sm text-muted-foreground">
            Placed {new Date(order.placedAt).toLocaleString("en-GB")} ·{" "}
            {order.itemCount} item{order.itemCount === 1 ? "" : "s"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Link
            href={`/orders/${order.orderNumber}/invoice`}
            className="inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted"
          >
            <Printer className="size-4" data-slot="icon" />
            Invoice
          </Link>
          {order.status === "pending" ? (
            <CancelOrderButton orderId={order.id} orderNumber={order.orderNumber} />
          ) : null}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* --- items --------------------------------------------- */}
          <section className="rounded-lg border" aria-labelledby="items-heading">
            <h2
              id="items-heading"
              className="border-b px-4 py-3 text-base font-semibold"
            >
              Items
            </h2>
            <ul className="divide-y">
              {order.items.map((item) => (
                <li key={`${item.product}-${item.name}`} className="flex gap-4 p-4">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
                    {item.image ? (
                      <Image
                        src={item.image.url}
                        alt={item.image.alt}
                        fill
                        sizes="64px"
                        className="object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-muted-foreground">
                        <Package className="size-6" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      <Link
                        href={`/products/${item.slug}`}
                        className="hover:underline"
                      >
                        {item.name}
                      </Link>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.variantLabel ? (
                        <span className="mr-2 rounded border px-1.5 py-0.5">
                          {item.variantLabel}
                        </span>
                      ) : null}
                      {formatPrice(item.price)} × {item.qty}
                      {item.sku ? <> · SKU {item.sku}</> : null}
                    </p>
                  </div>

                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    {formatPrice(item.price * item.qty)}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {/* --- status history ------------------------------------- */}
          <section className="rounded-lg border" aria-labelledby="history-heading">
            <h2
              id="history-heading"
              className="border-b px-4 py-3 text-base font-semibold"
            >
              Status history
            </h2>
            <ol className="divide-y">
              {order.statusHistory.map((entry, index) => (
                <li
                  key={`${entry.status}-${entry.at}-${index}`}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm"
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
          </section>
          {/* --- delivery tracking ------------------------------------ */}
          <ShipmentCard shipment={order.shipment} />
        </div>

        {/* --- summary + address ------------------------------------ */}
        <aside className="space-y-6">
          <section className="rounded-lg border p-4" aria-labelledby="summary-heading">
            <h2 id="summary-heading" className="text-base font-semibold">
              Summary
            </h2>
            <dl className="mt-3 space-y-2 text-sm">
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
          </section>

          <section className="rounded-lg border p-4" aria-labelledby="address-heading">
            <h2 id="address-heading" className="text-base font-semibold">
              Shipping address
            </h2>
            <address className="mt-3 space-y-0.5 text-sm not-italic text-muted-foreground">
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
          </section>

          <section className="rounded-lg border p-4" aria-labelledby="payment-heading">
            <h2 id="payment-heading" className="text-base font-semibold">
              Payment
            </h2>
            <p className="mt-3 text-sm text-muted-foreground">
              {PAYMENT_LABELS[order.paymentMethod] ?? order.paymentMethod}
            </p>
            {order.note ? (
              <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">
                <span className="block font-medium text-foreground">Your note</span>
                {order.note}
              </p>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  );
}

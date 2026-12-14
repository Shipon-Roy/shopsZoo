import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { connection } from "next/server";

import { PrintButton } from "@/components/store/print-button";
import { SignInPrompt } from "@/components/store/sign-in-prompt";
import { PageSkeleton } from "@/components/store/skeletons";
import { OrderStatusBadge } from "@/components/store/order-status-badge";
import { APP_NAME } from "@/config/constants";
import { can } from "@/lib/auth/guards";
import { getSessionUser } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/errors/api-error";
import { formatPrice } from "@/lib/utils/format";
import {
  getCustomerOrderByNumber,
  getOrderByNumber,
  type OrderDetailView,
} from "@/services/orders.service";

export const metadata: Metadata = {
  title: "Invoice",
  description: "Printable invoice for your ShopsZoo order",
};

interface PageProps {
  params: Promise<{ orderNumber: string }>;
}

const PAYMENT_LABELS: Record<string, string> = {
  cod: "Cash on Delivery",
};

/**
 * `/orders/[orderNumber]/invoice` — a print-friendly invoice (Phase 14).
 *
 * Ownership: the owning customer first (`getCustomerOrderByNumber`,
 * which answers 404 for anyone else); staff holding `orders:view` may
 * open any invoice (support desk, admin link) through `getOrderByNumber`.
 * There is no PDF dependency — `PrintButton` opens the browser's print
 * dialog, whose "Save as PDF" produces the downloadable file.
 */
export default function InvoicePage({ params }: PageProps) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Suspense fallback={<PageSkeleton />}>
        <InvoiceSection params={params} />
      </Suspense>
    </div>
  );
}

async function InvoiceSection({ params }: PageProps) {
  await connection();

  const { orderNumber } = await params;

  const user = await getSessionUser();
  if (!user) {
    return (
      <SignInPrompt
        title="this invoice"
        next={`/orders/${orderNumber}/invoice`}
        description="Sign in to view your order's invoice."
      />
    );
  }

  let order: OrderDetailView;
  try {
    order = await getCustomerOrderByNumber(user.id, orderNumber);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    // Not the caller's order — staff with `orders:view` may still open
    // it (the admin order page links here); everyone else gets the
    // same 404 as an unknown number.
    if (!(await can("orders", "view"))) notFound();
    try {
      order = await getOrderByNumber(orderNumber);
    } catch (nested) {
      if (nested instanceof NotFoundError) notFound();
      throw nested;
    }
  }

  const placed = new Date(order.placedAt);

  return (
    <div className="space-y-6">
      {/* --- screen-only controls --------------------------------- */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href={`/orders/${order.orderNumber}`}
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          ← Back to order
        </Link>
        <PrintButton />
      </div>

      {/* --- the document ------------------------------------------ */}
      <article className="space-y-6 rounded-lg border bg-card p-6 sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <div>
            <p className="text-lg font-bold tracking-tight">{APP_NAME}</p>
            <p className="text-xs text-muted-foreground">Invoice</p>
          </div>
          <div className="text-right text-sm">
            <p className="font-mono font-semibold">{order.orderNumber}</p>
            <p className="text-muted-foreground">
              {placed.toLocaleDateString("en-GB", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </p>
            <div className="mt-1 flex justify-end">
              <OrderStatusBadge status={order.status} />
            </div>
          </div>
        </header>

        <div className="grid gap-6 text-sm sm:grid-cols-2">
          <div>
            <h2 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
              Billed to
            </h2>
            <p className="font-medium">{order.shippingAddress.fullName}</p>
            <p className="text-muted-foreground">{order.shippingAddress.phone}</p>
            <p className="text-muted-foreground">
              {order.shippingAddress.addressLine1}
              {order.shippingAddress.addressLine2
                ? `, ${order.shippingAddress.addressLine2}`
                : ""}
              <br />
              {order.shippingAddress.city}
              {order.shippingAddress.district ? `, ${order.shippingAddress.district}` : ""}
              {order.shippingAddress.postalCode ? ` ${order.shippingAddress.postalCode}` : ""}
              <br />
              {order.shippingAddress.country}
            </p>
          </div>
          <div className="sm:text-right">
            <h2 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
              Payment
            </h2>
            <p className="font-medium">
              {PAYMENT_LABELS[order.paymentMethod] ?? order.paymentMethod}
            </p>
            <p className="text-muted-foreground">
              {order.paymentMethod === "cod"
                ? "Pay on delivery — collect from the courier."
                : ""}
            </p>
            {order.coupon ? (
              <p className="mt-1 text-muted-foreground">
                Coupon <span className="font-mono">{order.coupon.code}</span> applied
              </p>
            ) : null}
          </div>
        </div>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase text-muted-foreground">
              <th className="py-2 pr-2 font-medium">#</th>
              <th className="py-2 pr-2 font-medium">Item</th>
              <th className="py-2 pr-2 text-right font-medium">Qty</th>
              <th className="py-2 pr-2 text-right font-medium">Unit</th>
              <th className="py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item, index) => (
              <tr key={`${item.product}-${item.name}-${index}`} className="border-b align-top last:border-0">
                <td className="py-2.5 pr-2 tabular-nums text-muted-foreground">
                  {index + 1}
                </td>
                <td className="py-2.5 pr-2">
                  <p className="font-medium">{item.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.variantLabel ? `${item.variantLabel} · ` : ""}
                    {item.sku ? `SKU ${item.sku}` : item.slug}
                  </p>
                </td>
                <td className="py-2.5 pr-2 text-right tabular-nums">{item.qty}</td>
                <td className="py-2.5 pr-2 text-right tabular-nums">
                  {formatPrice(item.price)}
                </td>
                <td className="py-2.5 text-right tabular-nums">
                  {formatPrice(item.price * item.qty)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex justify-end">
          <dl className="w-full max-w-64 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="tabular-nums">{formatPrice(order.subtotal)}</dd>
            </div>
            {order.discount > 0 ? (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <dt>Discount{order.coupon ? ` (${order.coupon.code})` : ""}</dt>
                <dd className="tabular-nums">−{formatPrice(order.discount)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Shipping</dt>
              <dd className="tabular-nums">
                {order.shippingFee === 0 ? "Free" : formatPrice(order.shippingFee)}
              </dd>
            </div>
            <div className="flex justify-between border-t pt-1.5 text-base font-semibold">
              <dt>Total</dt>
              <dd className="tabular-nums">{formatPrice(order.total)}</dd>
            </div>
          </dl>
        </div>

        {order.note ? (
          <p className="border-t pt-4 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">Note:</span> {order.note}
          </p>
        ) : null}

        <footer className="border-t pt-4 text-center text-xs text-muted-foreground">
          Thank you for shopping with {APP_NAME}. This invoice was generated for order{" "}
          <span className="font-mono">{order.orderNumber}</span>.
        </footer>
      </article>
    </div>
  );
}

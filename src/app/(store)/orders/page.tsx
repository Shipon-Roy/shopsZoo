import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Package } from "lucide-react";
import { Suspense } from "react";
import { connection } from "next/server";

import { OrderStatusBadge } from "@/components/store/order-status-badge";
import { PageSkeleton } from "@/components/store/skeletons";
import { Pagination } from "@/components/store/pagination";
import { SignInPrompt } from "@/components/store/sign-in-prompt";
import { Button } from "@/components/ui/button";
import { getSessionUser } from "@/lib/auth/session";
import { formatPrice } from "@/lib/utils/format";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseMyOrdersQuery } from "@/lib/validations/order.schema";
import { listCustomerOrders } from "@/services/orders.service";

export const metadata: Metadata = {
  title: "My orders",
  description: "Your order history on ShopsZoo",
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const PAYMENT_LABELS: Record<string, string> = {
  cod: "Cash on Delivery",
};

/**
 * `/orders` — the signed-in customer's order history, newest first.
 *
 * `searchParams` is parsed leniently (a hand-edited URL must never
 * 500) *inside* the Suspense boundary, so the shell (heading) stays
 * instant and only the data streams; guests get a sign-in prompt that
 * returns here afterwards.
 */
export default function OrdersPage({ searchParams }: PageProps) {
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-bold tracking-tight">Your orders</h1>
      <Suspense fallback={<PageSkeleton />}>
        <OrdersSection searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function OrdersSection({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();

  const query = parseMyOrdersQuery(flattenSearchParams(await searchParams));

  const user = await getSessionUser();
  if (!user) {
    return <SignInPrompt title="your orders" next="/orders" />;
  }

  const { items, meta } = await listCustomerOrders(user.id, query);

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-16 text-center">
        <Package className="size-10 text-muted-foreground" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-lg font-semibold">No orders yet</p>
          <p className="text-sm text-muted-foreground">
            When you place an order it will show up here.
          </p>
        </div>
        <Button asChild>
          <Link href="/products">Start shopping</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ul className="divide-y rounded-lg border">
        {items.map((order) => (
          <li key={order.id}>
            <Link
              href={`/orders/${order.orderNumber}`}
              className="flex flex-wrap items-center gap-3 p-4 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">{order.orderNumber}</p>
                <p className="text-xs text-muted-foreground">
                  {new Date(order.placedAt).toLocaleDateString("en-GB")} ·{" "}
                  {order.itemCount} item{order.itemCount === 1 ? "" : "s"} ·{" "}
                  {PAYMENT_LABELS[order.paymentMethod] ?? order.paymentMethod}
                </p>
              </div>

              <OrderStatusBadge status={order.status} />

              <span className="w-24 text-right font-semibold tabular-nums">
                {formatPrice(order.total)}
              </span>

              <ChevronRight
                className="size-4 text-muted-foreground"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>

      <Pagination basePath="/orders" currentParams={{}} meta={meta} />
    </div>
  );
}

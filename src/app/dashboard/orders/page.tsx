import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { OrderStatusBadge } from "@/components/store/order-status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ORDER_STATUSES } from "@/config/constants";
import { checkModuleAccess } from "@/lib/auth/guards";
import { formatPrice } from "@/lib/utils/format";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseOrdersQuery } from "@/lib/validations/order.schema";
import { listOrdersAdmin } from "@/services/orders-admin.service";

export const metadata = { title: "Orders" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const PAYMENT_LABELS: Record<string, string> = {
  cod: "Cash on Delivery",
};

/**
 * `/dashboard/orders` — every order for staff holding `orders:view`.
 *
 * Same shape as the products table: the page defers behind Suspense
 * (request-time `searchParams` + database), query params parse
 * leniently, and a moderator without the permission sees AccessDenied
 * instead of data.
 */
export default function OrdersPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading orders…</p>}>
      <OrderList searchParams={searchParams} />
    </Suspense>
  );
}

async function OrderList({ searchParams }: PageProps) {
  const access = await checkModuleAccess("orders", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="orders" action="view" />;
  }

  const query = parseOrdersQuery(flattenSearchParams(await searchParams));
  const { items, meta } = await listOrdersAdmin(query);

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    status: query.status === "all" ? undefined : query.status,
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Orders</h1>
        <p className="text-sm text-muted-foreground">
          {meta.total} order{meta.total === 1 ? "" : "s"} across the store.
        </p>
      </header>

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Order #, customer or email"
          aria-label="Search orders"
          className="lg:col-span-2"
        />
        <NativeSelect name="status" defaultValue={query.status} aria-label="Status">
          <option value="all">All statuses</option>
          {ORDER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {status[0].toUpperCase() + status.slice(1)}
            </option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="flex-1">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/orders">Reset</Link>
          </Button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No orders match this view</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Adjust the filters above — new orders arrive here instantly.
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Order</th>
                    <th className="px-4 py-2.5 font-medium">Customer</th>
                    <th className="px-4 py-2.5 font-medium">Placed</th>
                    <th className="px-4 py-2.5 text-right font-medium">Items</th>
                    <th className="px-4 py-2.5 text-right font-medium">Total</th>
                    <th className="px-4 py-2.5 font-medium">Payment</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3 font-medium">{item.orderNumber}</td>
                      <td className="px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate">{item.customerName}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {item.customerEmail}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(item.placedAt).toLocaleString("en-GB")}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {item.itemCount}
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        {formatPrice(item.total)}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {PAYMENT_LABELS[item.paymentMethod] ?? item.paymentMethod}
                      </td>
                      <td className="px-4 py-3">
                        <OrderStatusBadge status={item.status} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/dashboard/orders/${item.id}`}>View</Link>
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
        basePath="/dashboard/orders"
        params={filterParams}
      />
    </div>
  );
}

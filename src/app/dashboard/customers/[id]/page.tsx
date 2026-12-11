import { ArrowLeft, Lock, Users } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { CustomerBlockAction } from "@/components/dashboard/customer-block-action";
import { CustomerProfileForm } from "@/components/dashboard/customer-profile-form";
import { CustomerStatusBadge } from "@/components/dashboard/customer-status-badge";
import { OrderStatusBadge } from "@/components/store/order-status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { NotFoundError } from "@/lib/errors/api-error";
import { hasPermission } from "@/lib/permissions";
import { formatPrice } from "@/lib/utils/format";
import { objectIdSchema } from "@/lib/validations/common";
import { getCustomerDetail } from "@/services/customers.service";

export const metadata = { title: "Customer detail" };

interface PageProps {
  params: Promise<{ id: string }>;
}

/**
 * `/dashboard/customers/[id]` — one customer with lifetime stats,
 * their latest orders and the management controls.
 *
 * Reading needs `customers:view`; the profile form additionally
 * receives `customers:update` and the block button `customers:block`,
 * so the UI matches the permissions the APIs enforce. An unknown id
 * (or a staff id — only customers are described here) is a 404.
 */
export default function CustomerDetailPage({ params }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading customer…</p>}>
      <CustomerDetail params={params} />
    </Suspense>
  );
}

async function CustomerDetail({ params }: PageProps) {
  const access = await checkModuleAccess("customers", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="customers" action="view" />;
  }

  const { actor } = access;
  const canUpdate = hasPermission(actor.role, actor.permissions, "customers", "update");
  const canBlock = hasPermission(actor.role, actor.permissions, "customers", "block");

  const { id } = await params;
  // A malformed id is a 404, not a database cast error.
  if (!objectIdSchema.safeParse(id).success) notFound();

  let customer;
  try {
    customer = await getCustomerDetail(id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const stats = [
    { label: "Orders", value: String(customer.stats.orderCount) },
    { label: "Total spend", value: formatPrice(customer.stats.totalSpend) },
    { label: "Wishlist", value: String(customer.stats.wishlistCount) },
    {
      label: "Last order",
      value: customer.stats.lastOrderAt
        ? new Date(customer.stats.lastOrderAt).toLocaleDateString("en-GB")
        : "—",
    },
  ];

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/dashboard/customers"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" data-slot="icon" />
          All customers
        </Link>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">{customer.name}</h1>
            <CustomerStatusBadge isBlocked={customer.isBlocked} />
            <span className="text-sm text-muted-foreground">{customer.email}</span>
          </div>

          {canBlock ? (
            <CustomerBlockAction
              customerId={customer.id}
              email={customer.email}
              isBlocked={customer.isBlocked}
            />
          ) : (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="size-3.5" data-slot="icon" />
              Blocking a customer needs the customers:block permission.
            </span>
          )}
        </div>

        <p className="mt-1 text-xs text-muted-foreground">
          Registered {new Date(customer.createdAt).toLocaleString("en-GB")}
          {customer.lastLoginAt
            ? ` · last login ${new Date(customer.lastLoginAt).toLocaleString("en-GB")}`
            : " · never signed in"}
        </p>
      </div>

      {/* --- stats ------------------------------------------------- */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{stat.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">{stat.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* --- recent orders ---------------------------------------- */}
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Recent orders</CardTitle>
              <CardDescription>
                The latest five — spend above excludes cancelled orders.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {customer.recentOrders.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  <Users className="mx-auto mb-2 size-5" data-slot="icon" />
                  This customer has not placed an order yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                        <th className="px-4 py-2.5 font-medium">Order</th>
                        <th className="px-4 py-2.5 font-medium">Placed</th>
                        <th className="px-4 py-2.5 text-right font-medium">Total</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customer.recentOrders.map((order) => (
                        <tr
                          key={order.id}
                          className="border-b last:border-0 hover:bg-muted/40"
                        >
                          <td className="px-4 py-3 font-medium">{order.orderNumber}</td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {new Date(order.placedAt).toLocaleDateString("en-GB")}
                          </td>
                          <td className="px-4 py-3 text-right font-medium tabular-nums">
                            {formatPrice(order.total)}
                          </td>
                          <td className="px-4 py-3">
                            <OrderStatusBadge status={order.status} />
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end">
                              <Button asChild variant="ghost" size="sm">
                                <Link href={`/dashboard/orders/${order.id}`}>View</Link>
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* --- profile ---------------------------------------------- */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Profile</CardTitle>
              <CardDescription>
                {canUpdate
                  ? "Name and phone only — the email is the login identity."
                  : "Editing the profile needs the customers:update permission."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {canUpdate ? (
                <CustomerProfileForm
                  initial={{
                    id: customer.id,
                    name: customer.name,
                    ...(customer.phone ? { phone: customer.phone } : {}),
                  }}
                />
              ) : (
                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Name</dt>
                    <dd className="text-right font-medium">{customer.name}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Email</dt>
                    <dd className="break-all text-right">{customer.email}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Phone</dt>
                    <dd className="text-right tabular-nums">
                      {customer.phone ?? "—"}
                    </dd>
                  </div>
                </dl>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

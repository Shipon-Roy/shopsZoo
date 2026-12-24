import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Package,
  Percent,
  ShieldCheck,
  Star,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";

import { OverviewRevenueChart } from "@/components/dashboard/overview-revenue-chart";
import { OrderStatusBadge } from "@/components/store/order-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { AuthContext } from "@/lib/auth/guards";
import {
  NOTIFICATION_FALLBACK_ICON,
  NOTIFICATION_ICONS,
  NOTIFICATION_LABELS,
} from "@/lib/notification-display";
import {
  modulesAccessibleBy,
  PERMISSION_MODULES,
  type PermissionModule,
} from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/utils/format";
import type { ActivityLogRow } from "@/services/activity-log.service";
import type {
  AnalyticsDayPoint,
  AnalyticsSummary,
  AnalyticsTopProduct,
} from "@/services/analytics.service";
import type {
  DashboardOverview,
  OverviewNotifications,
  OverviewOrders,
  OverviewProducts,
} from "@/services/overview.service";

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

const MODULE_LABELS: Record<PermissionModule, string> = {
  products: "Products",
  categories: "Categories",
  brands: "Brands",
  orders: "Orders",
  customers: "Customers",
  coupons: "Coupons",
  courier: "Courier",
  inventory: "Inventory",
  reviews: "Reviews",
  notifications: "Notifications",
  analytics: "Analytics",
  activity_logs: "Activity logs",
  moderators: "Moderators",
  settings: "Settings",
};

function formatShortDate(value: Date): string {
  return new Date(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

function formatFeedTime(value: Date): string {
  return new Date(value).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ------------------------------------------------------------------ */
/* KPIs                                                                */
/* ------------------------------------------------------------------ */

export interface OverviewKpi {
  label: string;
  value: string;
  note: string;
  icon: LucideIcon;
  tone: string;
}

export function OverviewKpiCard({ kpi }: { kpi: OverviewKpi }) {
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{kpi.label}</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums">
            {kpi.value}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{kpi.note}</p>
        </div>
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            kpi.tone,
          )}
        >
          <kpi.icon className="size-4" />
        </span>
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Needs attention                                                     */
/* ------------------------------------------------------------------ */

export interface OverviewAttentionItem {
  key: string;
  href: string;
  label: string;
  description: string;
  value: string;
  icon: LucideIcon;
  tone: string;
}

export function OverviewAttentionCard({
  items,
}: {
  items: OverviewAttentionItem[];
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Needs attention</CardTitle>
            <CardDescription>
              Queues and alerts from the modules you can access.
            </CardDescription>
          </div>
          {items.length > 0 ? (
            <Badge variant="secondary">
              {items.length} item{items.length === 1 ? "" : "s"}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            All clear — nothing is waiting for your attention right now.
          </div>
        ) : (
          <ul className="-mx-2 divide-y">
            {items.map((item) => (
              <li key={item.key}>
                <Link
                  href={item.href}
                  className="group flex items-center gap-3 rounded-md px-2 py-3 transition-colors hover:bg-muted/50"
                >
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg",
                      item.tone,
                    )}
                  >
                    <item.icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{item.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {item.description}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    {item.value}
                  </span>
                  <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Recent orders                                                       */
/* ------------------------------------------------------------------ */

export function OverviewRecentOrdersCard({ orders }: { orders: OverviewOrders }) {
  const { recent, statusCounts } = orders;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Recent orders</CardTitle>
            <CardDescription>
              The latest {recent.length} of {statusCounts.all} order
              {statusCounts.all === 1 ? "" : "s"} in the store.
            </CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/orders">
              View all
              <ArrowRight className="size-4" data-slot="icon" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {recent.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center">
            <p className="text-sm font-medium">No orders yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              New customer orders will appear here as soon as they are placed.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                  <th className="pb-2 pr-3 font-medium">Order</th>
                  <th className="px-3 pb-2 font-medium">Customer</th>
                  <th className="px-3 pb-2 font-medium">Status</th>
                  <th className="px-3 pb-2 text-right font-medium">Total</th>
                  <th className="pb-2 pl-3 text-right font-medium">Placed</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((order) => (
                  <tr key={order.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs font-medium">
                      <Link
                        href={`/dashboard/orders/${order.id}`}
                        className="hover:text-primary hover:underline"
                      >
                        {order.orderNumber}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="max-w-40 truncate font-medium">
                        {order.customerName}
                      </p>
                      <p className="max-w-40 truncate text-xs text-muted-foreground">
                        {order.city}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <OrderStatusBadge status={order.status} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums">
                      {formatPrice(order.total)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-3 text-right text-xs text-muted-foreground">
                      {formatShortDate(order.placedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Top products                                                        */
/* ------------------------------------------------------------------ */

export function OverviewTopProductsCard({
  topProducts,
}: {
  topProducts: AnalyticsTopProduct[];
}) {
  const top = topProducts.slice(0, 5);
  const maxRevenue = Math.max(...top.map((product) => product.revenue), 1);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Top products</CardTitle>
            <CardDescription>
              Best sellers by revenue in the last 30 days.
            </CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/analytics">
              Details
              <ArrowRight className="size-4" data-slot="icon" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {top.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No product sales in the last 30 days yet.
          </div>
        ) : (
          <ol className="space-y-3">
            {top.map((product, index) => (
              <li key={product.productId} className="space-y-1.5">
                <div className="flex items-center gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-muted-foreground">
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{product.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {product.qty} sold
                    </p>
                  </div>
                  <p className="shrink-0 text-sm font-medium tabular-nums">
                    {formatPrice(product.revenue)}
                  </p>
                </div>
                <div className="ml-9 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-emerald-500"
                    style={{
                      width: `${Math.max(4, (product.revenue / maxRevenue) * 100)}%`,
                    }}
                  />
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Revenue trend                                                       */
/* ------------------------------------------------------------------ */

export function OverviewRevenueTrendCard({
  summary,
  revenueByDay,
}: {
  summary: AnalyticsSummary;
  revenueByDay: AnalyticsDayPoint[];
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Revenue trend</CardTitle>
            <CardDescription>
              Daily non-cancelled revenue · last 30 days
            </CardDescription>
          </div>
          <div className="text-right">
            <p className="text-sm font-semibold tabular-nums">
              {formatPrice(summary.revenue)}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {summary.orders} order{summary.orders === 1 ? "" : "s"}
            </p>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {summary.orders === 0 ? (
          <div className="flex h-44 items-center justify-center rounded-lg border border-dashed px-4 text-center text-sm text-muted-foreground">
            No sales in the last 30 days yet.
          </div>
        ) : (
          <OverviewRevenueChart data={revenueByDay} />
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Low stock watchlist                                                 */
/* ------------------------------------------------------------------ */

export function OverviewLowStockCard({
  products,
}: {
  products: OverviewProducts;
}) {
  const needsRestock = products.lowStock + products.outOfStock;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Low stock watchlist</CardTitle>
            <CardDescription>
              {products.lowStock} low stock · {products.outOfStock} out of stock
            </CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/inventory">
              Inventory
              <ArrowRight className="size-4" data-slot="icon" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {products.watchlist.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            {products.statusCounts.published === 0
              ? "Publish a product to start tracking stock here."
              : "All published products are above their stock thresholds."}
          </div>
        ) : (
          <>
            <ul className="-mx-2 divide-y">
              {products.watchlist.map((product) => {
                const out = product.stock <= 0;
                return (
                  <li key={product.id}>
                    <Link
                      href={`/dashboard/products/${product.id}`}
                      className="flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-muted/50"
                    >
                      <span
                        className={cn(
                          "flex size-8 shrink-0 items-center justify-center rounded-lg",
                          out
                            ? "bg-destructive/10 text-destructive"
                            : "bg-amber-500/15 text-amber-700 dark:text-amber-400",
                        )}
                      >
                        {out ? (
                          <AlertTriangle className="size-4" />
                        ) : (
                          <Package className="size-4" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {product.name}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          Threshold {product.lowStockThreshold}
                        </span>
                      </span>
                      <Badge
                        variant={out ? "destructive" : "outline"}
                        className={
                          out
                            ? undefined
                            : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                        }
                      >
                        {out ? "Out" : `${product.stock} left`}
                      </Badge>
                    </Link>
                  </li>
                );
              })}
            </ul>
            {needsRestock > products.watchlist.length ? (
              <p className="mt-2 text-xs text-muted-foreground">
                +{needsRestock - products.watchlist.length} more product
                {needsRestock - products.watchlist.length === 1 ? "" : "s"} at or
                below threshold.
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

export function OverviewNotificationsCard({
  notifications,
}: {
  notifications: OverviewNotifications;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Notifications</CardTitle>
            <CardDescription>
              {notifications.unread > 0
                ? `${notifications.unread} unread in your inbox`
                : "Your inbox is up to date"}
            </CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/notifications">
              Open inbox
              <ArrowRight className="size-4" data-slot="icon" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {notifications.recent.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            No notifications yet — real store events will show up here.
          </p>
        ) : (
          <ul className="-mx-2 divide-y">
            {notifications.recent.map((item) => {
              const Icon = NOTIFICATION_ICONS[item.type] ?? NOTIFICATION_FALLBACK_ICON;
              const inner = (
                <>
                  <span
                    className={cn(
                      "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg",
                      item.read
                        ? "bg-muted text-muted-foreground"
                        : "bg-primary/10 text-primary",
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start gap-2">
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-sm",
                          item.read ? "" : "font-medium",
                        )}
                      >
                        {item.title}
                      </span>
                      {!item.read ? (
                        <span
                          className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
                          aria-label="Unread"
                        />
                      ) : null}
                    </span>
                    {item.body ? (
                      <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                        {item.body}
                      </span>
                    ) : null}
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {NOTIFICATION_LABELS[item.type] ?? "Update"} ·{" "}
                      {formatFeedTime(item.createdAt)}
                    </span>
                  </span>
                </>
              );

              return (
                <li key={item.id}>
                  {item.link && item.link.startsWith("/") ? (
                    <Link
                      href={item.link}
                      className="flex items-start gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-muted/50"
                    >
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex items-start gap-3 px-2 py-2.5">
                      {inner}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Recent activity                                                     */
/* ------------------------------------------------------------------ */

export function OverviewActivityCard({
  activity,
}: {
  activity: ActivityLogRow[];
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Recent activity</CardTitle>
            <CardDescription>Latest staff actions in the audit log.</CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/activity-logs">
              View all
              <ArrowRight className="size-4" data-slot="icon" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {activity.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            No staff activity recorded yet.
          </p>
        ) : (
          <ul className="-mx-2 divide-y">
            {activity.map((item) => {
              const actorName = item.actor?.name ?? "Deleted account";
              const initials =
                actorName
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0]?.toUpperCase() ?? "")
                  .join("") || "SY";

              return (
                <li key={item.id} className="flex gap-3 px-2 py-2.5">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
                    {initials}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-snug">
                      <span className="font-medium">{actorName}</span>{" "}
                      <span className="text-muted-foreground">
                        {item.description ?? `${item.action} ${item.module}`}
                      </span>
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono">
                        {item.module}
                      </span>
                      <span>{formatFeedTime(item.createdAt)}</span>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Store snapshot                                                      */
/* ------------------------------------------------------------------ */

interface SnapshotTile {
  key: string;
  href: string;
  label: string;
  value: string;
  note: string;
  icon: LucideIcon;
  tone: string;
}

export function OverviewSnapshotCard({
  overview,
}: {
  overview: DashboardOverview;
}) {
  const tiles: SnapshotTile[] = [];

  if (overview.products) {
    const p = overview.products;
    tiles.push({
      key: "products",
      href: "/dashboard/products",
      label: "Products",
      value: String(p.statusCounts.total),
      note: `${p.statusCounts.published} published · ${p.statusCounts.draft} draft`,
      icon: Package,
      tone: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
    });
  }

  if (overview.customers) {
    const c = overview.customers;
    tiles.push({
      key: "customers",
      href: "/dashboard/customers",
      label: "Customers",
      value: String(c.total),
      note: `${c.blocked} blocked`,
      icon: Users,
      tone: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
    });
  }

  if (overview.reviews) {
    const r = overview.reviews;
    tiles.push({
      key: "reviews",
      href: "/dashboard/reviews?status=pending",
      label: "Pending reviews",
      value: String(r.pending),
      note: `${r.total} review${r.total === 1 ? "" : "s"} in total`,
      icon: Star,
      tone: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    });
  }

  if (overview.coupons) {
    tiles.push({
      key: "coupons",
      href: "/dashboard/coupons",
      label: "Active coupons",
      value: String(overview.coupons.active),
      note: "Redeemable right now",
      icon: Percent,
      tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    });
  }

  if (overview.courier) {
    const { shipments, settlements } = overview.courier;
    tiles.push({
      key: "shipments",
      href: "/dashboard/shipments",
      label: "Shipments in progress",
      value: String(shipments.active),
      note: `${shipments.failed} failed · ${shipments.delivered} delivered`,
      icon: Truck,
      tone: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
    });
    tiles.push({
      key: "settlements",
      href: "/dashboard/shipments?settle=collected",
      label: "COD awaiting remittance",
      value: formatPrice(settlements.collectedAmount),
      note: `${settlements.collectedCount} collected · ${formatPrice(settlements.openAmount)} open`,
      icon: Wallet,
      tone: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
    });
  }

  if (tiles.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Store snapshot</CardTitle>
        <CardDescription>
          Live totals across the modules you can access.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tiles.map((tile) => (
            <Link
              key={tile.key}
              href={tile.href}
              className="group flex items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/40"
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-lg",
                  tile.tone,
                )}
              >
                <tile.icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted-foreground">
                  {tile.label}
                </span>
                <span className="mt-0.5 block text-lg font-semibold tracking-tight tabular-nums">
                  {tile.value}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {tile.note}
                </span>
              </span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Quick actions                                                       */
/* ------------------------------------------------------------------ */

export interface OverviewQuickAction {
  href: string;
  label: string;
  icon: LucideIcon;
}

export function OverviewQuickActionsCard({
  actions,
}: {
  actions: OverviewQuickAction[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Quick actions</CardTitle>
        <CardDescription>
          Permission-aware shortcuts to the areas you can use.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-2 sm:grid-cols-2">
          {actions.map((action) => (
            <Button
              key={`${action.href}-${action.label}`}
              asChild
              variant="outline"
              size="sm"
              className="justify-start"
            >
              <Link href={action.href}>
                <action.icon className="size-4" data-slot="icon" />
                {action.label}
              </Link>
            </Button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Access info + empty state                                           */
/* ------------------------------------------------------------------ */

export function OverviewAccessCard({ user }: { user: AuthContext }) {
  const accessible = modulesAccessibleBy(user.role, user.permissions);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Your access</CardTitle>
        <CardDescription>
          {user.role === "super_admin"
            ? "Full access to every dashboard module."
            : `${accessible.length} of ${PERMISSION_MODULES.length} modules granted`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {accessible.map((module) => (
            <Badge key={module} variant="outline" className="text-xs">
              {MODULE_LABELS[module]}
            </Badge>
          ))}
        </div>

        {user.role === "moderator" ? (
          user.permissions.length > 0 ? (
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                Assigned permissions ({user.permissions.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {user.permissions.map((key) => (
                  <Badge
                    key={key}
                    variant="secondary"
                    className="font-mono text-[10px]"
                  >
                    {key}
                  </Badge>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No permissions have been assigned yet. Ask the Super Admin to grant
              access.
            </p>
          )
        ) : (
          <p className="text-sm text-muted-foreground">
            As Super Admin you bypass per-key checks and can manage products,
            orders, customers, courier, coupons, moderators, analytics and
            settings.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function OverviewNoPermissionsCard() {
  return (
    <Card className="max-w-2xl border-dashed">
      <CardHeader>
        <span className="mb-1 flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <ShieldCheck className="size-5" data-slot="icon" />
        </span>
        <CardTitle className="text-base">No modules assigned yet</CardTitle>
        <CardDescription>
          Your moderator account does not have any dashboard permissions yet.
          Ask the Super Admin to assign the modules you need — this overview will
          fill in automatically.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Loading skeleton                                                    */
/* ------------------------------------------------------------------ */

export function OverviewSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading overview">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-64 animate-pulse rounded-md bg-muted" />
          <div className="h-4 w-80 max-w-full animate-pulse rounded-md bg-muted" />
        </div>
        <div className="h-8 w-32 animate-pulse rounded-lg bg-muted" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="h-28 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="h-56 animate-pulse rounded-xl bg-muted" />
          <div className="h-64 animate-pulse rounded-xl bg-muted" />
        </div>
        <div className="space-y-4">
          <div className="h-64 animate-pulse rounded-xl bg-muted" />
          <div className="h-56 animate-pulse rounded-xl bg-muted" />
        </div>
      </div>
    </div>
  );
}

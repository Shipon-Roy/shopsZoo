import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Bell,
  CircleDollarSign,
  Clock,
  FolderTree,
  PackageCheck,
  Percent,
  Plus,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Star,
  Store,
  Tag,
  TrendingUp,
  Truck,
  UserPlus,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import {
  OverviewAccessCard,
  OverviewActivityCard,
  OverviewAttentionCard,
  OverviewKpiCard,
  OverviewLowStockCard,
  OverviewNoPermissionsCard,
  OverviewNotificationsCard,
  OverviewQuickActionsCard,
  OverviewRecentOrdersCard,
  OverviewRevenueTrendCard,
  OverviewSkeleton,
  OverviewSnapshotCard,
  OverviewTopProductsCard,
  type OverviewAttentionItem,
  type OverviewKpi,
  type OverviewQuickAction,
} from "@/components/dashboard/overview-widgets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { loadAuthContext, type AuthContext } from "@/lib/auth/guards";
import type { UserRole } from "@/lib/auth/types";
import {
  hasPermission,
  modulesAccessibleBy,
  type PermissionAction,
  type PermissionModule,
} from "@/lib/permissions";
import { formatPrice } from "@/lib/utils/format";
import { getDashboardOverview } from "@/services/overview.service";

export const metadata = { title: "Dashboard" };

const ROLE_LABEL: Record<UserRole, string> = {
  super_admin: "Super Admin",
  moderator: "Moderator",
  customer: "Customer",
};

const ROLE_DESCRIPTION: Record<UserRole, string> = {
  super_admin:
    "Full access across the store — here's the live pulse of orders, stock, customers and operations.",
  moderator:
    "Permissions are assigned per module by the Super Admin — here's the live snapshot of what you can access.",
  customer: "Customer accounts do not use the dashboard.",
};

const TONE = {
  emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  blue: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  indigo: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  violet: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  danger: "bg-destructive/10 text-destructive",
} as const;

/**
 * `/dashboard` — the staff overview.
 *
 * The page itself only requires a signed-in staff account; every widget
 * inside it is gated by the caller's real permissions (the data service
 * skips unauthorized queries entirely). The request-time session read and
 * live aggregates sit behind `<Suspense>` so Cache Components can keep the
 * shell static while the dashboard streams in.
 */
export default function DashboardPage() {
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <DashboardOverview />
    </Suspense>
  );
}

async function DashboardOverview() {
  let user: AuthContext | null = null;

  try {
    user = await loadAuthContext();
  } catch {
    // Blocked account — the session must not keep working.
    user = null;
  }

  if (!user) redirect("/login");
  if (user.role === "customer") redirect("/");

  const overview = await getDashboardOverview(user);
  const accessible = modulesAccessibleBy(user.role, user.permissions);
  const can = (module: PermissionModule, action: PermissionAction) =>
    hasPermission(user.role, user.permissions, module, action);

  const canViewAnalytics = can("analytics", "view");
  const canViewOrders = can("orders", "view");
  const canViewProducts = can("products", "view");
  const canCreateProduct = can("products", "create");
  const canApproveProducts = can("products", "approve");
  const canViewReviews = can("reviews", "view");
  const canViewCourier = can("courier", "view");
  const canCreateCoupon = can("coupons", "create");
  const canViewNotifications = can("notifications", "view");
  const canViewCategories = can("categories", "view");
  const canViewBrands = can("brands", "view");
  const canViewModerators = can("moderators", "view");
  const canViewSettings = can("settings", "view");

  const primaryAction: OverviewQuickAction | null = canCreateProduct
    ? { href: "/dashboard/products/new", label: "New product", icon: Plus }
    : canCreateCoupon
      ? { href: "/dashboard/coupons?new=1", label: "New coupon", icon: Percent }
      : canViewOrders
        ? {
            href: "/dashboard/orders?status=pending",
            label: "Review orders",
            icon: ShoppingCart,
          }
        : null;

  const quickActions: OverviewQuickAction[] = [];
  if (canCreateProduct) {
    quickActions.push({
      href: "/dashboard/products/new",
      label: "New product",
      icon: Plus,
    });
  }
  if (canViewOrders) {
    quickActions.push({
      href: "/dashboard/orders",
      label: "Orders",
      icon: ShoppingCart,
    });
  }
  if (canCreateCoupon) {
    quickActions.push({
      href: "/dashboard/coupons?new=1",
      label: "New coupon",
      icon: Percent,
    });
  }
  if (canViewCategories) {
    quickActions.push({
      href: "/dashboard/categories",
      label: "Categories",
      icon: FolderTree,
    });
  }
  if (canViewBrands) {
    quickActions.push({
      href: "/dashboard/brands",
      label: "Brands",
      icon: Tag,
    });
  }
  if (canViewModerators) {
    quickActions.push({
      href: "/dashboard/moderators",
      label: "Moderators",
      icon: ShieldCheck,
    });
  }
  if (canViewSettings) {
    quickActions.push({
      href: "/dashboard/settings",
      label: "Store settings",
      icon: Settings,
    });
  }
  if (canViewAnalytics) {
    quickActions.push({
      href: "/dashboard/analytics",
      label: "Analytics",
      icon: BarChart3,
    });
  }
  quickActions.push({ href: "/", label: "Storefront", icon: Store });

  /* --- KPI row: analytics summary, or the order pipeline as fallback --- */
  let kpis: OverviewKpi[] = [];
  let kpiHeading = "Last 30 days";
  let kpiSubtitle =
    "Live sales performance — cancelled orders excluded from revenue.";
  let kpiHref = "/dashboard/analytics";
  let kpiLinkLabel = "Open analytics";

  if (overview.analytics) {
    const summary = overview.analytics.summary;
    kpis = [
      {
        label: "Revenue",
        value: formatPrice(summary.revenue),
        note: "Cancelled orders excluded",
        icon: CircleDollarSign,
        tone: TONE.emerald,
      },
      {
        label: "Orders",
        value: String(summary.orders),
        note: `${summary.cancelledOrders} cancelled in this window`,
        icon: ShoppingCart,
        tone: TONE.blue,
      },
      {
        label: "Average order value",
        value: summary.orders > 0 ? formatPrice(summary.aov) : "—",
        note: "Revenue ÷ orders",
        icon: TrendingUp,
        tone: TONE.violet,
      },
      {
        label: "New customers",
        value: String(summary.newCustomers),
        note: "Registered in the last 30 days",
        icon: UserPlus,
        tone: TONE.amber,
      },
    ];
  } else if (overview.orders) {
    const counts = overview.orders.statusCounts;
    const inProgress = counts.confirmed + counts.processing + counts.shipped;
    kpiHeading = "Orders at a glance";
    kpiSubtitle = "All-time order pipeline across every status.";
    kpiHref = "/dashboard/orders";
    kpiLinkLabel = "Open orders";
    kpis = [
      {
        label: "Total orders",
        value: String(counts.all),
        note: `${counts.cancelled} cancelled`,
        icon: ShoppingCart,
        tone: TONE.blue,
      },
      {
        label: "Pending",
        value: String(counts.pending),
        note: "Awaiting staff confirmation",
        icon: Clock,
        tone: TONE.amber,
      },
      {
        label: "In progress",
        value: String(inProgress),
        note: "Confirmed, processing or shipped",
        icon: Truck,
        tone: TONE.indigo,
      },
      {
        label: "Delivered",
        value: String(counts.delivered),
        note: "Completed orders",
        icon: PackageCheck,
        tone: TONE.emerald,
      },
    ];
  }

  /* --- Needs-attention queue ------------------------------------------ */
  const attentionItems: OverviewAttentionItem[] = [];

  if (overview.orders && canViewOrders) {
    const pending = overview.orders.statusCounts.pending;
    if (pending > 0) {
      attentionItems.push({
        key: "pending-orders",
        href: "/dashboard/orders?status=pending",
        label: "Pending orders",
        description: "Waiting for staff confirmation",
        value: String(pending),
        icon: ShoppingCart,
        tone: TONE.amber,
      });
    }
  }

  if (overview.courier && canViewCourier) {
    const failed = overview.courier.shipments.failed;
    if (failed > 0) {
      attentionItems.push({
        key: "failed-shipments",
        href: "/dashboard/shipments?status=failed",
        label: "Failed deliveries",
        description: "Shipments that need follow-up",
        value: String(failed),
        icon: Truck,
        tone: TONE.danger,
      });
    }

    const { collectedCount, collectedAmount } = overview.courier.settlements;
    if (collectedCount > 0) {
      attentionItems.push({
        key: "cod-collected",
        href: "/dashboard/shipments?settle=collected",
        label: "COD collected awaiting remittance",
        description: "Courier holds cash that has not been remitted",
        value: formatPrice(collectedAmount),
        icon: Wallet,
        tone: TONE.emerald,
      });
    }
  }

  if (overview.products && canViewProducts) {
    const { lowStock, outOfStock } = overview.products;
    if (lowStock + outOfStock > 0) {
      attentionItems.push({
        key: "low-stock",
        href: "/dashboard/inventory",
        label: "Low stock products",
        description: `${outOfStock} out of stock · ${lowStock} low stock`,
        value: String(lowStock + outOfStock),
        icon: AlertTriangle,
        tone: TONE.amber,
      });
    }

    const pendingApproval = overview.products.pendingApproval;
    if (canApproveProducts && pendingApproval > 0) {
      attentionItems.push({
        key: "pending-approvals",
        href: "/dashboard/products",
        label: "Products awaiting approval",
        description: "Moderator submissions waiting for a decision",
        value: String(pendingApproval),
        icon: BadgeCheck,
        tone: TONE.sky,
      });
    }
  }

  if (overview.reviews && canViewReviews) {
    const pending = overview.reviews.pending;
    if (pending > 0) {
      attentionItems.push({
        key: "pending-reviews",
        href: "/dashboard/reviews?status=pending",
        label: "Reviews awaiting moderation",
        description: "Customer reviews waiting for a verdict",
        value: String(pending),
        icon: Star,
        tone: TONE.violet,
      });
    }
  }

  if (overview.notifications && canViewNotifications) {
    const unread = overview.notifications.unread;
    if (unread > 0) {
      attentionItems.push({
        key: "unread-notifications",
        href: "/dashboard/notifications?status=unread",
        label: "Unread notifications",
        description: "New messages in your inbox",
        value: String(unread),
        icon: Bell,
        tone: TONE.blue,
      });
    }
  }

  const showAttentionCard =
    canViewOrders ||
    canViewReviews ||
    canViewProducts ||
    canViewCourier ||
    canViewNotifications;

  const hasMainLeft =
    showAttentionCard || Boolean(overview.orders) || Boolean(overview.analytics);
  const hasMainRight =
    Boolean(overview.analytics) ||
    Boolean(overview.products) ||
    Boolean(overview.notifications) ||
    Boolean(overview.activity);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">
              Welcome back, {user.name}
            </h1>
            <Badge variant={user.role === "super_admin" ? "default" : "secondary"}>
              {ROLE_LABEL[user.role]}
            </Badge>
          </div>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {ROLE_DESCRIPTION[user.role]}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/">
              <Store className="size-4" data-slot="icon" />
              View storefront
            </Link>
          </Button>
          {primaryAction ? (
            <Button asChild size="sm">
              <Link href={primaryAction.href}>
                <primaryAction.icon className="size-4" data-slot="icon" />
                {primaryAction.label}
              </Link>
            </Button>
          ) : null}
        </div>
      </header>

      {accessible.length === 0 ? <OverviewNoPermissionsCard /> : null}

      {kpis.length > 0 ? (
        <section aria-labelledby="overview-kpis-heading" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2
                id="overview-kpis-heading"
                className="text-sm font-semibold"
              >
                {kpiHeading}
              </h2>
              <p className="text-xs text-muted-foreground">{kpiSubtitle}</p>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href={kpiHref}>
                {kpiLinkLabel}
                <ArrowRight className="size-4" data-slot="icon" />
              </Link>
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {kpis.map((kpi) => (
              <OverviewKpiCard key={kpi.label} kpi={kpi} />
            ))}
          </div>
        </section>
      ) : null}

      {hasMainLeft || hasMainRight ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {showAttentionCard ? (
              <OverviewAttentionCard items={attentionItems} />
            ) : null}
            {overview.orders ? (
              <OverviewRecentOrdersCard orders={overview.orders} />
            ) : null}
            {overview.analytics ? (
              <OverviewTopProductsCard
                topProducts={overview.analytics.topProducts}
              />
            ) : null}
          </div>

          <div className="space-y-4">
            {overview.analytics ? (
              <OverviewRevenueTrendCard
                summary={overview.analytics.summary}
                revenueByDay={overview.analytics.revenueByDay}
              />
            ) : null}
            {overview.products ? (
              <OverviewLowStockCard products={overview.products} />
            ) : null}
            {overview.notifications ? (
              <OverviewNotificationsCard
                notifications={overview.notifications}
              />
            ) : null}
            {overview.activity ? (
              <OverviewActivityCard activity={overview.activity} />
            ) : null}
          </div>
        </div>
      ) : null}

      {overview.products ||
      overview.customers ||
      overview.reviews ||
      overview.coupons ||
      overview.courier ? (
        <OverviewSnapshotCard overview={overview} />
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <OverviewQuickActionsCard actions={quickActions} />
        <OverviewAccessCard user={user} />
      </div>
    </div>
  );
}

"use client";

import {
  BarChart3,
  Boxes,
  ChartColumn,
  FolderTree,
  LayoutDashboard,
  Megaphone,
  Package,
  Percent,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Star,
  Tag,
  Truck,
  User,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import type { PermissionModule } from "@/lib/permissions";

interface NavItem {
  href: string;
  label: string;
  /** `null` = visible to every staff role. */
  module: PermissionModule | null;
  icon: LucideIcon;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Overview", module: null, icon: LayoutDashboard },
  { href: "/dashboard/products", label: "Products", module: "products", icon: Package },
  { href: "/dashboard/inventory", label: "Inventory", module: "products", icon: Boxes },
  { href: "/dashboard/categories", label: "Categories", module: "categories", icon: FolderTree },
  { href: "/dashboard/brands", label: "Brands", module: "brands", icon: Tag },
  { href: "/dashboard/orders", label: "Orders", module: "orders", icon: ShoppingCart },
  { href: "/dashboard/customers", label: "Customers", module: "customers", icon: Users },
  { href: "/dashboard/coupons", label: "Coupons", module: "coupons", icon: Percent },
  { href: "/dashboard/shipments", label: "Shipments", module: "courier", icon: Truck },
  { href: "/dashboard/reviews", label: "Reviews", module: "reviews", icon: Star },
  { href: "/dashboard/analytics", label: "Analytics", module: "analytics", icon: BarChart3 },
  { href: "/dashboard/reports", label: "Reports", module: "analytics", icon: ChartColumn },
  { href: "/dashboard/notifications", label: "Notifications", module: "notifications", icon: Megaphone },
  { href: "/dashboard/moderators", label: "Moderators", module: "moderators", icon: ShieldCheck },
  { href: "/dashboard/activity-logs", label: "Activity", module: "activity_logs", icon: Settings },
  { href: "/dashboard/account", label: "My account", module: null, icon: User },
  { href: "/dashboard/settings", label: "Settings", module: "settings", icon: Settings },
];

interface SidebarNavProps {
  /** Modules the signed-in user may access (computed on the server). */
  modules: PermissionModule[];
  /** Unread notification count for the badge (0 hides it). */
  unread?: number;
  /** `horizontal` renders the mobile top bar variant. */
  variant?: "vertical" | "horizontal";
  onNavigate?: () => void;
}

/**
 * Permission-aware navigation.
 *
 * `modules` is computed server-side from the database, so a moderator only
 * ever sees the sections the Super Admin granted. This is presentation only —
 * the server rejects unauthorized API calls regardless of what is rendered.
 */
export function SidebarNav({
  modules,
  unread = 0,
  variant = "vertical",
  onNavigate,
}: SidebarNavProps) {
  const pathname = usePathname();

  const visible = NAV_ITEMS.filter(
    (item) => item.module === null || modules.includes(item.module),
  );

  /** The Overview link must not light up for every nested dashboard URL. */
  const isActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));

  /** Unread pill — only the Notifications entry ever carries one. */
  const renderBadge = (item: NavItem) =>
    item.href === "/dashboard/notifications" && unread > 0 ? (
      <span
        className={
          variant === "horizontal"
            ? "inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold tabular-nums text-primary-foreground"
            : "ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold tabular-nums text-primary-foreground"
        }
        aria-label={`${unread} unread notifications`}
      >
        {unread > 99 ? "99+" : unread}
      </span>
    ) : null;

  if (variant === "horizontal") {
    return (
      <nav
        aria-label="Dashboard"
        className="flex gap-1 overflow-x-auto px-3 py-2"
      >
        {visible.map((item) => {
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition-colors",
                active
                  ? "bg-primary/10 font-medium text-primary"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <item.icon className="size-4" />
              {item.label}
              {renderBadge(item)}
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <nav aria-label="Dashboard" className="flex flex-col gap-0.5 px-3">
      {visible.map((item) => {
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors",
              active
                ? "bg-primary/10 font-medium text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <item.icon className="size-4" />
            {item.label}
            {renderBadge(item)}
          </Link>
        );
      })}
    </nav>
  );
}

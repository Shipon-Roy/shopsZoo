import Link from "next/link";
import { Bell, Heart, LayoutDashboard, Package, User } from "lucide-react";
import { connection } from "next/server";

import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { Button } from "@/components/ui/button";
import { getSessionUser } from "@/lib/auth/session";
import { unreadCount } from "@/services/notifications.service";

/**
 * Sign-in / account controls in the header.
 *
 * `connection()` guarantees the session read runs at request time (the
 * header's static shell must never depend on it); the component stays
 * inside the header's <Suspense> boundary so the shell prerenders.
 * The customer bell badge counts the viewer's own unread rows (Phase
 * 15) — one extra count query, only for signed-in customers.
 */
export async function AccountArea() {
  await connection();

  const user = await getSessionUser();

  if (!user) {
    return (
      <div className="flex items-center gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href="/login">Sign in</Link>
        </Button>
        <Button asChild size="sm" className="hidden sm:inline-flex">
          <Link href="/register">Create account</Link>
        </Button>
      </div>
    );
  }

  const isStaff = user.role === "super_admin" || user.role === "moderator";
  // Staff read their inbox in the dashboard; the bell is the
  // customer's read surface (Phase 15).
  const unread = isStaff ? 0 : await unreadCount(user.id);

  return (
    <div className="flex items-center gap-1">
      <span
        className="hidden max-w-40 truncate text-sm text-muted-foreground md:inline"
        title={user.email}
      >
        {user.name}
      </span>
      {isStaff ? (
        <Button asChild variant="ghost" size="sm">
          <Link href="/dashboard">
            <LayoutDashboard className="size-4" data-slot="icon" />
            Dashboard
          </Link>
        </Button>
      ) : (
        <>
          <Button asChild variant="ghost" size="sm" className="relative">
            <Link
              href="/account/notifications"
              aria-label={
                unread > 0
                  ? `Notifications (${unread} unread)`
                  : "Notifications"
              }
            >
              <Bell className="size-4" data-slot="icon" />
              <span className="hidden sm:inline">Notifications</span>
              {unread > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium leading-4 text-primary-foreground"
                >
                  {unread > 9 ? "9+" : unread}
                </span>
              ) : null}
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/account">
              <User className="size-4" data-slot="icon" />
              <span className="hidden sm:inline">Account</span>
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/wishlist">
              <Heart className="size-4" data-slot="icon" />
              <span className="hidden sm:inline">Wishlist</span>
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/orders">
              <Package className="size-4" data-slot="icon" />
              <span className="hidden sm:inline">Orders</span>
            </Link>
          </Button>
        </>
      )}
      <SignOutButton />
    </div>
  );
}

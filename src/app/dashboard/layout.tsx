import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { SignOutButton } from "@/components/dashboard/sign-out-button";
import { SidebarNav } from "@/components/dashboard/sidebar-nav";
import { DashboardThemeProvider } from "@/components/dashboard/theme-provider";
import { DashboardThemeToggle } from "@/components/dashboard/theme-toggle";
import { APP_NAME } from "@/config/constants";
import { loadAuthContext } from "@/lib/auth/guards";
import type { UserRole } from "@/lib/auth/types";
import { modulesAccessibleBy, hasPermission, type PermissionModule } from "@/lib/permissions";
import { Badge } from "@/components/ui/badge";
import { unreadCount } from "@/services/notifications.service";

const ROLE_LABEL: Record<UserRole, string> = {
  super_admin: "Super Admin",
  moderator: "Moderator",
  customer: "Customer",
};

export default function DashboardLayout({ children }: { children: ReactNode }) {
  // The session read happens at request time, so it must sit behind a
  // <Suspense> boundary (Cache Components). The shell streams in once the
  // session resolves; unauthorized visitors are redirected from inside it.
  return (
    <DashboardThemeProvider>
      <Suspense fallback={<DashboardLoading />}>
        <DashboardShell>{children}</DashboardShell>
      </Suspense>
    </DashboardThemeProvider>
  );
}

function DashboardLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
      Loading dashboard…
    </div>
  );
}

async function DashboardShell({ children }: { children: ReactNode }) {
  let user: Awaited<ReturnType<typeof loadAuthContext>> = null;

  try {
    user = await loadAuthContext();
  } catch {
    // Blocked account — treat as signed out and send back to the login page.
    user = null;
  }

  if (!user) redirect("/login");
  // The dashboard is a staff area; customers return to the storefront.
  if (user.role === "customer") redirect("/");

  const modules: PermissionModule[] = modulesAccessibleBy(user.role, user.permissions);

  // Sidebar badge: only for staff who may actually open the inbox, and
  // a badge failure must never take the whole shell down.
  let unreadNotifications = 0;
  if (hasPermission(user.role, user.permissions, "notifications", "view")) {
    try {
      unreadNotifications = await unreadCount(user.id);
    } catch {
      unreadNotifications = 0;
    }
  }

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r bg-background md:flex">
        <div className="flex items-center gap-2 border-b px-4 py-4">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-xs font-black text-primary-foreground">
            SZ
          </span>
          <span className="text-sm font-semibold tracking-tight">{APP_NAME}</span>
        </div>

        <div className="flex-1 overflow-y-auto py-3">
          <SidebarNav modules={modules} unread={unreadNotifications} />
        </div>

        <div className="border-t px-3 py-3">
          <Link
            href="/dashboard/account"
            className="mb-2 block rounded-md px-2 py-1.5 transition-colors hover:bg-muted"
            title="Open my account"
          >
            <p className="truncate text-sm font-medium">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          </Link>
          <p className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Theme
          </p>
          <DashboardThemeToggle className="mb-2 w-full" />
          <SignOutButton />
        </div>
      </aside>

      {/* Mobile header */}
      <div className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur md:hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
            <span className="flex size-6 items-center justify-center rounded-md bg-primary text-[10px] font-black text-primary-foreground">
              SZ
            </span>
            {APP_NAME} Admin
          </Link>
          <div className="flex items-center gap-1">
            <DashboardThemeToggle compact />
            <SignOutButton />
          </div>
        </div>
        <div className="border-t">
          <SidebarNav modules={modules} unread={unreadNotifications} variant="horizontal" />
        </div>
      </div>

      <main className="min-w-0 flex-1">
        <div className="border-b bg-muted/30 px-4 py-2.5 md:hidden">
          <Badge variant="secondary" className="text-[10px]">
            {ROLE_LABEL[user.role]}
          </Badge>
        </div>
        <div className="p-4 md:p-6">{children}</div>
      </main>
    </div>
  );
}

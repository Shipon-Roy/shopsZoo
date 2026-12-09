import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { loadAuthContext } from "@/lib/auth/guards";
import type { UserRole } from "@/lib/auth/types";
import { modulesAccessibleBy, PERMISSION_MODULES } from "@/lib/permissions";

export const metadata = { title: "Dashboard" };

const ROLE_DESCRIPTION: Record<UserRole, string> = {
  super_admin:
    "Full access to every module — products, orders, customers, courier, coupons, analytics and settings.",
  moderator:
    "Access is limited to the permissions explicitly assigned by the Super Admin.",
  customer: "Customer accounts do not use the dashboard.",
};

export default function DashboardPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <DashboardOverview />
    </Suspense>
  );
}

async function DashboardOverview() {
  let user: Awaited<ReturnType<typeof loadAuthContext>> = null;

  try {
    user = await loadAuthContext();
  } catch {
    user = null;
  }

  if (!user) redirect("/login");
  if (user.role === "customer") redirect("/");

  const accessible = modulesAccessibleBy(user.role, user.permissions);
  const roleLabel =
    user.role === "super_admin" ? "Super Admin" : user.role === "moderator" ? "Moderator" : "Customer";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Welcome, {user.name}</h1>
          <p className="text-sm text-muted-foreground">{ROLE_DESCRIPTION[user.role]}</p>
        </div>
        <Badge variant={user.role === "super_admin" ? "default" : "secondary"}>
          {roleLabel}
        </Badge>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Your access</CardTitle>
            <CardDescription>
              {user.role === "super_admin"
                ? "Super Admins can access every dashboard module."
                : `${accessible.length} of ${PERMISSION_MODULES.length} modules granted`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-1.5">
              {accessible.map((module) => (
                <Badge key={module} variant="outline" className="text-xs">
                  {module.replace(/_/g, " ")}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Available permissions</CardTitle>
            <CardDescription>
              {user.role === "super_admin"
                ? "You bypass permission checks by role."
                : "Exact permission keys assigned to your account"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {user.role === "super_admin" ? (
              <p className="text-sm text-muted-foreground">
                As Super Admin you can manage products, orders, customers, courier settings,
                coupons, moderators, analytics and platform settings.
              </p>
            ) : user.permissions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {user.permissions.map((key) => (
                  <Badge key={key} variant="secondary" className="font-mono text-[10px]">
                    {key}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No permissions have been assigned yet. Ask the Super Admin to grant you
                access.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>What&apos;s next</CardTitle>
          <CardDescription>
            Dashboard modules ship with their features in later phases
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
            <li>
              <Link href="/" className="text-primary hover:underline">
                Storefront
              </Link>{" "}
              — product browsing arrives in Phase 3
            </li>
            <li>Product, category and brand management — Phase 4</li>
            <li>Cart, checkout and COD orders — Phase 5</li>
            <li>Courier integration — Phase 6</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

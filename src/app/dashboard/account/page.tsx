import { redirect } from "next/navigation";
import { Suspense } from "react";

import { DashboardAccountView } from "@/components/dashboard/account-view";
import { loadAuthContext, type AuthContext } from "@/lib/auth/guards";
import type { UserRole } from "@/lib/auth/types";
import { getProfile } from "@/services/account.service";

export const metadata = { title: "My account" };

const ROLE_LABEL: Record<UserRole, string> = {
  super_admin: "Super Admin",
  moderator: "Moderator",
  customer: "Customer",
};

/**
 * `/dashboard/account` — any signed-in staff member's own account.
 *
 * Deliberately not gated by a module permission: every staff role may
 * manage their own profile and password, and the underlying
 * `/api/account/profile` + `/api/account/password` routes scope every
 * write to the session user. The session read needs a request, so the
 * content streams inside <Suspense> (Cache Components).
 */
export default function DashboardAccountPage() {
  return (
    <Suspense
      fallback={<p className="text-sm text-muted-foreground">Loading account…</p>}
    >
      <AccountContent />
    </Suspense>
  );
}

async function AccountContent() {
  let actor: AuthContext | null = null;
  try {
    actor = await loadAuthContext();
  } catch {
    // Blocked account — treat as signed out.
    actor = null;
  }

  if (!actor) redirect("/login");
  if (actor.role === "customer") redirect("/");

  const profile = await getProfile(actor.id);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">My account</h1>
        <p className="text-sm text-muted-foreground">
          Manage your own profile and sign-in password. Changes here affect only
          your staff account.
        </p>
      </header>

      <DashboardAccountView profile={profile} roleLabel={ROLE_LABEL[actor.role]} />
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { PasswordCard } from "@/components/account/password-card";
import { AccessDenied } from "@/components/dashboard/access-denied";
import { SettingsForm } from "@/components/dashboard/settings-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { getStoreSettings } from "@/services/settings.service";

export const metadata = { title: "Settings" };

/**
 * `/dashboard/settings` — store-wide configuration (Settings module).
 *
 * Reading needs `settings:view`; the store form is editable only with
 * `settings:update`, and the API enforces the same permission again.
 * Saved values drive the storefront header brand, announcement bar,
 * footer details, delivery pricing, order numbers and the ordering
 * pause state. The "Password" card changes the signed-in user's own
 * password (session-scoped, so it needs no module permission — every
 * staff member also has /dashboard/account with profile + password).
 */
export default function SettingsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading settings…</p>}>
      <SettingsContent />
    </Suspense>
  );
}

async function SettingsContent() {
  const access = await checkModuleAccess("settings", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="settings" action="view" />;
  }

  const { actor } = access;
  const canUpdate = hasPermission(actor.role, actor.permissions, "settings", "update");
  const settings = await getStoreSettings();

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Storefront details, delivery pricing, order numbering, ordering status
          and social links.
          {settings.updatedAt
            ? ` Last saved ${new Date(settings.updatedAt).toLocaleString("en-GB")}.`
            : " Still using the default values."}{" "}
          <Link
            href="/dashboard/account"
            className="underline underline-offset-4 hover:text-foreground"
          >
            My account
          </Link>{" "}
          has your own profile and password.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Store configuration</CardTitle>
          <CardDescription>
            Changes take effect on the next storefront request; new checkouts use the
            saved delivery rule immediately.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SettingsForm
            initial={{
              storeName: settings.storeName,
              tagline: settings.tagline,
              supportEmail: settings.supportEmail,
              supportPhone: settings.supportPhone,
              address: settings.address,
              announcement: settings.announcement,
              shippingFee: settings.shippingFee,
              freeShippingThreshold: settings.freeShippingThreshold,
              orderPrefix: settings.orderPrefix,
              ordersPaused: settings.ordersPaused,
              ordersPausedMessage: settings.ordersPausedMessage,
              facebookUrl: settings.facebookUrl,
              instagramUrl: settings.instagramUrl,
              twitterUrl: settings.twitterUrl,
              youtubeUrl: settings.youtubeUrl,
            }}
            canUpdate={canUpdate}
          />
        </CardContent>
      </Card>

      <PasswordCard
        idPrefix="settings-password"
        description="Change the password for your own signed-in account. You will need your current one, and the new password must differ from it. Other signed-in devices keep their sessions until the cookie expires."
      />
    </div>
  );
}

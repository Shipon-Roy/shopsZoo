"use client";

import { PasswordCard } from "@/components/account/password-card";
import { ProfileCard } from "@/components/account/profile-card";
import type { ProfileDTO } from "@/services/account.service";

/**
 * Staff self-service panel on `/dashboard/account`: the signed-in
 * moderator or Super Admin edits their own name/phone and changes their
 * own password. Both calls target `/api/account/*`, which always takes
 * the user id from the session — no path parameter can address another
 * account, and none of these actions require a module permission.
 */
export function DashboardAccountView({
  profile,
  roleLabel,
}: {
  profile: ProfileDTO;
  roleLabel: string;
}) {
  return (
    <div className="space-y-4">
      <ProfileCard
        initial={profile}
        idPrefix="staff-profile"
        roleLabel={roleLabel}
        description="Your staff profile. The email is your sign-in identity and the role is managed by a Super Admin."
        emailNote="Contact a Super Admin if your email needs to be corrected."
      />
      <PasswordCard
        idPrefix="staff-password"
        description="Change your sign-in password. You will need your current one, and the new password must differ from it. Other signed-in devices keep their existing sessions until the cookie expires."
      />
    </div>
  );
}

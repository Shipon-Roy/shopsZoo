import { expect, test } from "@playwright/test";

import { ADMIN_EMAIL, ADMIN_PASSWORD, settle, signIn } from "./helpers";

/**
 * Staff self-service end-to-end: the signed-in Super Admin opens
 * `/dashboard/account` from the sidebar, updates their own phone number,
 * changes their password (wrong current password rejected first, then the
 * real change), and sees the same password card on `/dashboard/settings`.
 * Both the phone and the password are restored through the real API in
 * `finally` so later specs keep the seeded credentials.
 */
test.describe("staff account", () => {
  test("updates own profile and password from the dashboard", async ({ page }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: 20_000,
    });
    await settle(page);

    // Visible to every staff role because it carries no module permission.
    await page.locator("aside").getByRole("link", { name: "My account" }).click();
    await page.waitForURL((url) => url.pathname === "/dashboard/account", {
      timeout: 20_000,
    });
    await settle(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("My account");

    const phone = page.getByLabel("Phone (optional)");
    const originalPhone = await phone.inputValue();
    const testPhone =
      originalPhone === "01711111111" ? "01722222222" : "01711111111";
    const tempPassword = "E2eTempPass987";

    let profileChanged = false;
    let passwordChanged = false;

    try {
      // --- profile: save, then confirm persistence after a hard reload ---
      await phone.fill(testPhone);
      await page.getByRole("button", { name: "Save profile" }).click();
      await expect(page.getByText("Profile saved.")).toBeVisible();
      profileChanged = true;
      await page.reload();
      await settle(page);
      await expect(page.getByLabel("Phone (optional)")).toHaveValue(testPhone);

      // --- password: wrong current password is rejected, then the real one ---
      const current = page.getByLabel("Current password");
      const next = page.getByLabel("New password", { exact: true });
      const confirm = page.getByLabel("Confirm new password", { exact: true });
      const change = page.getByRole("button", { name: "Change password" });

      await current.fill("WrongPass123");
      await next.fill(tempPassword);
      await confirm.fill(tempPassword);
      await change.click();
      await expect(page.getByText("Current password is incorrect")).toBeVisible();

      await current.fill(ADMIN_PASSWORD);
      await next.fill(tempPassword);
      await confirm.fill(tempPassword);
      const changed = page.waitForResponse(
        (response) =>
          response.url().includes("/api/account/password") &&
          response.request().method() === "POST",
      );
      await change.click();
      expect((await changed).ok()).toBeTruthy();
      passwordChanged = true;
      await expect(
        page.getByText("Password changed. Use it the next time you sign in."),
      ).toBeVisible();

      // The password card is also present on store settings for convenience.
      await page.goto("/dashboard/settings");
      await settle(page);
      await expect(page.getByLabel("Current password")).toBeVisible();
    } finally {
      if (profileChanged) {
        const restoredProfile = await page.request.patch("/api/account/profile", {
          data: { phone: originalPhone },
        });
        expect(restoredProfile.ok()).toBeTruthy();
      }
      if (passwordChanged) {
        const restoredPassword = await page.request.post("/api/account/password", {
          data: { currentPassword: tempPassword, newPassword: ADMIN_PASSWORD },
        });
        expect(restoredPassword.ok()).toBeTruthy();
      }
    }
  });
});

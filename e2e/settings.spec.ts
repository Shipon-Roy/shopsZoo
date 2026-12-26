import { expect, test } from "@playwright/test";

import { ADMIN_EMAIL, ADMIN_PASSWORD, settle, signIn } from "./helpers";

/**
 * Store settings end-to-end: the grouped form validates new fields, saves
 * through the real API, survives a reload, the saved social link shows up
 * in the storefront footer and pausing orders blocks the cart/checkout UI.
 * Original values and the admin cart are restored afterwards so later
 * specs (and local databases) keep their prior settings.
 */
test.describe("store settings", () => {
  test("validates and saves shipping/social/pause settings and reflects them on the storefront", async ({
    page,
  }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.waitForURL((url) => url.pathname === "/dashboard", {
      timeout: 20_000,
    });
    await settle(page);

    await page.goto("/dashboard/settings");
    await settle(page);

    const facebook = page.getByLabel("Facebook URL");
    const fee = page.getByLabel("Delivery fee (৳)");
    const orderingStatus = page.getByLabel("Ordering status");
    const pauseMessage = page.getByLabel("Pause message");
    const save = page.getByRole("button", { name: "Save settings" });

    const originalFacebook = await facebook.inputValue();
    const originalFee = await fee.inputValue();
    const originalStatus = await orderingStatus.inputValue();
    const originalMessage = await pauseMessage.inputValue();
    const testFacebook = "https://example.com/shopszoo-e2e";
    const testFee = originalFee === "75" ? "85" : "75";
    const testPauseMessage = "E2E: ordering is paused until further notice.";

    try {
      // Non-http(s) text is rejected inline before any request is sent.
      await facebook.fill("not-a-valid-url");
      await save.click();
      await expect(page.getByText("Enter a valid http(s) URL").first()).toBeVisible();

      await facebook.fill(testFacebook);
      await fee.fill(testFee);
      await orderingStatus.selectOption("paused");
      await pauseMessage.fill(testPauseMessage);
      const saved = page.waitForResponse(
        (response) =>
          response.url().includes("/api/admin/settings") &&
          response.request().method() === "PATCH",
      );
      await save.click();
      expect((await saved).ok()).toBeTruthy();
      await expect(page.getByText("Settings saved.")).toBeVisible();

      // The saved values come back from the server after a hard reload.
      await page.reload();
      await settle(page);
      await expect(page.getByLabel("Facebook URL")).toHaveValue(testFacebook);
      await expect(page.getByLabel("Delivery fee (৳)")).toHaveValue(testFee);
      await expect(page.getByLabel("Ordering status")).toHaveValue("paused");
      await expect(page.getByLabel("Pause message")).toHaveValue(testPauseMessage);

      // The storefront footer renders the social link.
      await page.goto("/");
      await settle(page);
      const footerLink = page.locator(`footer a[href="${testFacebook}"]`);
      await expect(footerLink).toBeVisible();
      await expect(footerLink).toHaveText("Facebook");

      // Paused ordering is visible in the cart and blocks checkout placement.
      const card = page
        .locator('a[href^="/products/"]:not(:has-text("Out of stock"))')
        .first();
      await expect(card).toBeVisible();
      await card.click();
      await expect(page).toHaveURL(/\/products\/[\w-]+$/);
      await page.getByRole("button", { name: "Add to cart" }).click();
      await expect(
        page.locator('[role="status"]').filter({ hasText: "Added 1 ×" }),
      ).toBeVisible();

      await page.goto("/cart");
      await settle(page);
      await expect(page.getByText(testPauseMessage)).toBeVisible();
      await expect(page.getByRole("button", { name: "Checkout paused" })).toBeDisabled();
      await expect(
        page.getByRole("link", { name: "Proceed to checkout" }),
      ).toHaveCount(0);

      await page.goto("/checkout");
      await settle(page);
      await expect(page.getByText(testPauseMessage)).toBeVisible();
      await expect(page.getByRole("button", { name: "Place order" })).toBeDisabled();
    } finally {
      await page.request.delete("/api/cart").catch(() => undefined);
      const restored = await page.request.patch("/api/admin/settings", {
        data: {
          facebookUrl: originalFacebook,
          shippingFee: Number(originalFee),
          ordersPaused: originalStatus === "paused",
          ordersPausedMessage: originalMessage,
        },
      });
      expect(restored.ok()).toBeTruthy();
    }
  });
});

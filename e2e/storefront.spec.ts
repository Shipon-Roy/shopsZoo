import { expect, test } from "@playwright/test";

import { settle } from "./helpers";

/**
 * Storefront smoke (Phase 16 — §8): the pages a visitor sees before
 * signing in, served by the live database seeded in global setup —
 * no fixtures, no mocked catalogue.
 */
test("renders the hero and links into the live catalogue", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    /all in one zoo/,
  );

  await page.goto("/products");
  // Settle before clicking: a soft navigation issued too early is
  // dropped by the client router (see `settle` in helpers.ts).
  await settle(page);
  // An in-stock card: the seed gives every product stock, so this is
  // a real product, not a fixture row.
  const card = page
    .locator('a[href^="/products/"]:not(:has-text("Out of stock"))')
    .first();
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading")).toBeVisible();

  await card.click();
  await expect(page).toHaveURL(/\/products\/[\w-]+$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(/৳\d/).first()).toBeVisible();

  // The purchase control is enabled — this product can actually be bought.
  await expect(page.getByRole("button", { name: "Add to cart" })).toBeEnabled();
});

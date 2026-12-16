import { expect, test } from "@playwright/test";

import { signWebhookBody } from "../src/lib/webhooks/signature";
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  CUSTOMER_PASSWORD,
  settle,
  signIn,
  uniqueEmail,
} from "./helpers";

/**
 * One real order, end to end (Phase 16 — §8).
 *
 * Every step drives the shipped UI and the shipped HTTP contracts:
 * registration → catalogue → cart → checkout → staff confirmation →
 * shipment booking → a **signed** courier webhook → delivery → COD
 * settlement → the customer's own tracking view. Nothing is stubbed;
 * the database is the one the app is actually serving.
 *
 * The tests are serial and share module state on purpose: later steps
 * act on the exact order/tracking number earlier steps produced, so a
 * failure upstream skips the rest instead of inventing a new order.
 */
test.describe.serial("order lifecycle", () => {
  let customerEmail = "";
  let orderNumber = "";
  /** `/dashboard/orders/<id>` — the staff detail page. */
  let orderPath = "";
  let trackingNumber = "";

  test("customer registers, shops and places a COD order", async ({
    page,
  }) => {
    customerEmail = uniqueEmail();

    await page.goto("/register");
    await settle(page);
    await page.getByLabel("Full name").fill("E2E Shopper");
    await page.getByLabel("Email").fill(customerEmail);
    await page.getByLabel("Phone (optional)").fill("01712345678");
    await page.getByLabel("Password").fill(CUSTOMER_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();

    // Registration signs the customer in and lands them on the storefront.
    await page.waitForURL((url) => url.pathname === "/", { timeout: 20_000 });

    // Shop from the live grid: an in-stock product from the seeded catalogue.
    await page.goto("/products");
    await settle(page);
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
    await page.getByRole("link", { name: "Proceed to checkout" }).click();
    await page.waitForURL(/\/checkout$/, { timeout: 20_000 });

    await page.getByLabel("Full name").fill("E2E Shopper");
    await page.getByLabel("Phone").fill("01712345678");
    await page.getByLabel("City").fill("Dhaka");
    await page.getByLabel("District").fill("Dhaka");
    await page.getByLabel("Street address").fill("12 Green Road");
    await page.getByRole("button", { name: "Place order" }).click();

    await page.waitForURL(/\/orders\/SZ-\d{6}$/, { timeout: 30_000 });
    orderNumber = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(orderNumber).toMatch(/^SZ-\d{6}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      orderNumber,
    );

    // Placement fires `order_placed` for the customer: the bell counts it.
    const bell = page.locator('a[aria-label^="Notifications"]');
    await expect(bell).toHaveAttribute(
      "aria-label",
      /^Notifications \(\d+ unread\)$/,
    );

    await settle(page);
    await bell.click();
    await page.waitForURL(/\/account\/notifications/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Notifications",
    );
    await expect(page.getByText(`Order ${orderNumber} received`)).toBeVisible();
  });

  test("staff confirms the order and books a shipment", async ({ page }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);

    await page.goto("/dashboard/orders");
    await settle(page);
    const row = page.locator("tr", { hasText: orderNumber });
    await row.getByRole("link", { name: "View" }).click();
    await page.waitForURL(/\/dashboard\/orders\/[\w-]+$/, { timeout: 20_000 });
    orderPath = new URL(page.url()).pathname;

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      orderNumber,
    );

    // pending → confirmed: the first legal move of the order machine.
    await page.getByRole("button", { name: "Mark Confirmed" }).click();
    await expect(
      page.getByRole("button", { name: "Mark Processing" }),
    ).toBeVisible();

    // Booking needs a confirmed order; without COURIER_* credentials the
    // in-house courier is the only bookable provider (the HTTP option
    // renders disabled with a reason).
    await page.getByLabel("Courier").selectOption("manual");
    await page.getByRole("button", { name: "Book shipment" }).click();

    const tracking = page.getByText(/^SZ-[0-9a-f]{16}$/);
    await expect(tracking).toBeVisible({ timeout: 20_000 });
    trackingNumber = (await tracking.textContent())?.trim() ?? "";
    expect(trackingNumber).toMatch(/^SZ-[0-9a-f]{16}$/);

    // The courier control now offers the legal moves from `booked`.
    await expect(
      page.getByRole("button", { name: "In transit" }),
    ).toBeVisible();
  });

  test("a signed courier webhook advances the shipment; tampering is rejected", async ({
    request,
  }) => {
    const secret = process.env.COURIER_WEBHOOK_SECRET ?? "";
    expect(
      secret,
      "COURIER_WEBHOOK_SECRET must be set (see .env.local / the CI job env)",
    ).not.toBe("");

    const body = JSON.stringify({
      eventId: `e2e-${Date.now()}`,
      type: "shipment.in_transit",
      trackingNumber,
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signWebhookBody(secret, timestamp, body);
    const headers = {
      "content-type": "application/json",
      "x-courier-timestamp": timestamp,
      "x-courier-signature": signature,
    };

    // Unsigned and tampered deliveries are rejected before any database
    // work — trust comes from the HMAC, never from a session.
    const unsigned = await request.post("/api/webhooks/courier/manual", {
      headers: { "content-type": "application/json" },
      data: body,
    });
    expect(unsigned.status()).toBe(401);

    const tampered = await request.post("/api/webhooks/courier/manual", {
      headers: { ...headers, "x-courier-signature": "0".repeat(64) },
      data: body,
    });
    expect(tampered.status()).toBe(401);

    // The real event, signed exactly the way the courier signs it.
    const accepted = await request.post("/api/webhooks/courier/manual", {
      headers,
      data: body,
    });
    expect(accepted.status()).toBe(200);
    expect((await accepted.json()).data).toMatchObject({
      outcome: "processed",
    });

    // A redelivery of a finished event is an acknowledgement, not a re-run.
    const redelivery = await request.post("/api/webhooks/courier/manual", {
      headers,
      data: body,
    });
    expect(redelivery.status()).toBe(200);
    expect((await redelivery.json()).data).toMatchObject({
      outcome: "duplicate",
    });

    // The public tracking endpoint reflects the courier's move — and
    // exposes nothing but the public fields (no order, no ids, no staff).
    const publicView = await request.get(`/api/shipments/${trackingNumber}`);
    expect(publicView.status()).toBe(200);
    const view = (await publicView.json()).data;
    expect(view.status).toBe("in_transit");
    expect(Object.keys(view).sort()).toEqual([
      "bookedAt",
      "courier",
      "status",
      "statusHistory",
      "trackingNumber",
    ]);

    // An unknown tracking number is an honest 404, not an empty 200.
    const missing = await request.get("/api/shipments/SZ-ffffffffffffffff");
    expect(missing.status()).toBe(404);
  });

  test("staff completes the delivery; settlement, webhook log and reports follow", async ({
    page,
  }) => {
    await signIn(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto(orderPath);
    await settle(page);

    // The webhook's move is what the dashboard now shows.
    await expect(
      page.getByRole("button", { name: "Out for delivery" }),
    ).toBeVisible();

    const shipmentGroup = page.getByRole("group", {
      name: "Change shipment status",
    });
    await shipmentGroup
      .getByRole("button", { name: "Out for delivery" })
      .click();
    // The next move only renders once the server accepted the previous
    // one — the control re-derives its buttons from the new status.
    await shipmentGroup.getByRole("button", { name: "Delivered" }).click();
    // Terminal state: the control replaces itself with the delivered
    // message. Asserting on the "Delivered" *button* would pass before
    // the request even finished (the button we just clicked already
    // says "Delivered"), which lets the next navigation abort the
    // in-flight POST — this text only exists after the write landed.
    await expect(
      page.getByText("This shipment is delivered — no further moves."),
    ).toBeVisible();
    await settle(page);

    // The order machine never moves implicitly with the shipment.
    const orderGroup = page.getByRole("group", { name: "Change order status" });
    await expect(
      orderGroup.getByText("Confirmed", { exact: true }),
    ).toBeVisible();

    // Delivery of a COD order collects its settlement, and the signed
    // event is on the record — both on the shipments dashboard.
    await page.goto("/dashboard/shipments");

    const settlementsTable = page
      .getByRole("table")
      .filter({ hasText: "Reference / reason" });
    await expect(settlementsTable).toBeVisible();
    await expect(
      settlementsTable.locator("tr", { hasText: orderNumber }),
    ).toContainText("Collected");

    const webhookTable = page.getByRole("table").filter({ hasText: "Outcome" });
    await expect(webhookTable).toBeVisible();
    const eventRow = webhookTable.locator("tr", { hasText: trackingNumber });
    await expect(eventRow).toContainText("shipment.in_transit");
    await expect(eventRow).toContainText("Processed");

    // The staff reports surface renders its real sections.
    await page.goto("/dashboard/reports");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reports");
    for (const title of [
      "Sales over time",
      "Revenue by category",
      "Courier performance",
      "Cash on delivery",
    ]) {
      await expect(page.getByText(title, { exact: true })).toBeVisible();
    }
  });

  test("the customer sees the delivered shipment on their order page", async ({
    page,
  }) => {
    await signIn(page, customerEmail, CUSTOMER_PASSWORD);

    await page.goto(`/orders/${orderNumber}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      orderNumber,
    );

    // The customer's own tracking card: courier, number, timeline.
    await expect(
      page.getByRole("heading", { name: "Delivery tracking" }),
    ).toBeVisible();
    await expect(page.getByText(trackingNumber)).toBeVisible();
    await expect(page.getByText("Delivered", { exact: true }).first()).toBeVisible();
  });
});

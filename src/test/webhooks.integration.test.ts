import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import {
  bookShipmentSchema,
  setShipmentStatusSchema,
} from "@/lib/validations/shipment.schema";
import { listWebhookEventsQuerySchema } from "@/lib/validations/webhook.schema";
import { signWebhookBody } from "@/lib/webhooks/signature";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { CodSettlement } from "@/models/CodSettlement";
import { Notification } from "@/models/Notification";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { Shipment } from "@/models/Shipment";
import { User } from "@/models/User";
import { WebhookEvent } from "@/models/WebhookEvent";
import {
  bookShipment,
  updateShipmentStatus,
} from "@/services/shipments.service";
import {
  listWebhookEvents,
  processCourierWebhook,
} from "@/services/webhooks.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

// The webhook secret must exist before ANY module reads (and caches)
// the env — `vi.hoisted` runs before the imports below evaluate. A
// secret already defined in `.env.local` wins, so the suite signs
// with whatever the environment actually has.
const WEBHOOK_SECRET = vi.hoisted(() => {
  process.env.COURIER_WEBHOOK_SECRET ??= "vitest-webhook-secret";
  return process.env.COURIER_WEBHOOK_SECRET;
});

/**
 * Phase 16 integration tests: courier webhooks (§7).
 *
 * Covers the full pipeline the route executes: HMAC verification,
 * idempotent claim (duplicate → ack, no re-run), the type → status
 * mapping, provider-scoped shipment matching, the shared state
 * machine with its conditional update, settlement collection on
 * delivery, the staff `delivery_failed` notification, malformed-body
 * handling, the admin event list, and the `courier:view` RBAC gate.
 * Permission probes run through the real `requirePermission()` guard
 * with a mocked session — the same rules the routes enforce.
 */

const sessionState = vi.hoisted(() => ({
  user: null as {
    id: string;
    email: string;
    name: string;
    role: string;
    isBlocked: boolean;
  } | null,
}));

vi.mock("@/lib/auth/session", () => ({
  getSessionUser: vi.fn(async () => sessionState.user),
}));

let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  roleId: string;
  productId: string;
  buyerId: string;
  superAdminId: string;
  /** Moderator with `courier:view` only. */
  viewerId: string;
  /** Moderator with no courier permissions at all. */
  outsiderId: string;
}

let fx: Fixtures;

let seq = 0;

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (!(error instanceof ApiError)) {
      throw new Error(`Expected an ApiError, received: ${String(error)}`);
    }
    return error;
  }
  throw new Error("Expected the promise to reject, but it resolved");
}

/** Signs the mocked session in as one of the fixture accounts. */
function signIn(userId: string, role: string, name = "Tester"): void {
  sessionState.user = {
    id: userId,
    email: `${role}@shopszoo.test`,
    name,
    role,
    isBlocked: false,
  };
}

/** The super-admin actor the shipment helpers act as. */
const superAdminActor = () => ({
  id: fx.superAdminId,
  name: "Super Admin",
  email: "admin@shopszoo.test",
  role: "super_admin" as const,
  permissions: [],
  isBlocked: false,
});

/** Places a COD order for the fixture buyer in the requested status. */
async function makeOrder(
  status: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; orderNumber: string }> {
  seq += 1;
  const orderNumber = `SZ-W${String(700000 + seq).padStart(6, "0")}`;
  const doc = await Order.create({
    orderNumber,
    user: fx.buyerId,
    items: [
      {
        product: fx.productId,
        name: "Shippable Gadget",
        slug: "shippable-gadget",
        price: 100,
        qty: 1,
      },
    ],
    subtotal: 100,
    shippingFee: 60,
    total: 160,
    paymentMethod: "cod",
    status,
    shippingAddress: {
      fullName: "Webhook Buyer",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
      district: "Dhaka",
      country: "Bangladesh",
    },
    statusHistory: [{ status, at: new Date(), byName: "Webhook Buyer" }],
    ...overrides,
  });
  return { id: doc._id.toString(), orderNumber };
}

/** Places an order and books its `manual` shipment (always available). */
async function makeBookedOrder(status = "processing") {
  const order = await makeOrder(status);
  const shipment = await bookShipment(
    order.id,
    bookShipmentSchema.parse({}),
    superAdminActor(),
  );
  return { order, shipment };
}

/**
 * Posts one signed webhook to the service exactly like the route
 * does: raw body + headers. `secret` defaults to the configured one
 * so a wrong-secret case is one argument away.
 */
function signedPost(
  provider: string,
  body: string | Record<string, unknown>,
  opts: {
    eventId?: string;
    type?: string;
    offsetSeconds?: number;
    secret?: string;
    omitSignature?: boolean;
    omitTimestamp?: boolean;
  } = {},
) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const timestamp = String(
    Math.floor(Date.now() / 1000) + (opts.offsetSeconds ?? 0),
  );
  const headers = new Headers();
  if (!opts.omitTimestamp) headers.set("x-courier-timestamp", timestamp);
  if (!opts.omitSignature) {
    headers.set(
      "x-courier-signature",
      signWebhookBody(opts.secret ?? WEBHOOK_SECRET, timestamp, raw),
    );
  }
  if (opts.eventId) headers.set("x-courier-event-id", opts.eventId);
  if (opts.type) headers.set("x-courier-event-type", opts.type);
  return processCourierWebhook(provider, raw, headers);
}

/** sha256 identity an anonymous body gets when it carries no id. */
function anonymousEventId(raw: string): string {
  return `sha256:${createHash("sha256").update(raw).digest("hex")}`;
}

beforeAll(async () => {
  if (process.env.TEST_MONGODB_URI) {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
  } else {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri("shopszoo_test");
  }

  await connectDB();

  const dbName = mongoose.connection.name;
  if (!/test/i.test(dbName)) {
    throw new Error(
      `Refusing to run tests against non-test database "${dbName}" — set TEST_MONGODB_URI to a *test* database.`,
    );
  }

  await Promise.all([
    Shipment.deleteMany({}),
    Order.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    ActivityLog.deleteMany({}),
    WebhookEvent.deleteMany({}),
    CodSettlement.deleteMany({}),
    Notification.deleteMany({}),
  ]);

  await Promise.all([
    Shipment.init(),
    Order.init(),
    Product.init(),
    WebhookEvent.init(),
    CodSettlement.init(),
  ]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const product = await Product.create({
    name: "Shippable Gadget",
    slug: "shippable-gadget",
    description: "Fixture for the webhook suite",
    category: category._id,
    price: 100,
    stock: 8,
    status: "published",
  });

  const [customerRole, adminRole, modRole] = await Promise.all([
    Role.create({ key: "customer", name: "Customer" }),
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
  ]);

  const [buyer, superAdmin, viewer, outsider] = await Promise.all([
    User.create({
      name: "Webhook Buyer",
      email: "buyer@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
    User.create({
      name: "Super Admin",
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: adminRole._id,
    }),
    User.create({
      name: "Webhook Viewer",
      email: "viewer@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["courier:view"],
    }),
    User.create({
      name: "Outsider Moderator",
      email: "outsider@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:view"],
    }),
  ]);

  fx = {
    roleId: customerRole._id.toString(),
    productId: product._id.toString(),
    buyerId: buyer._id.toString(),
    superAdminId: superAdmin._id.toString(),
    viewerId: viewer._id.toString(),
    outsiderId: outsider._id.toString(),
  };
}, 180_000);

afterAll(async () => {
  sessionState.user = null;
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  sessionState.user = null;
  await Promise.all([
    Shipment.deleteMany({}),
    Order.deleteMany({}),
    ActivityLog.deleteMany({}),
    WebhookEvent.deleteMany({}),
    CodSettlement.deleteMany({}),
    Notification.deleteMany({}),
  ]);
});

/* ------------------------------------------------------------------ */
/* Processing                                                          */
/* ------------------------------------------------------------------ */

describe("signed webhook processing", () => {
  it("applies a signed status event to the matching shipment", async () => {
    const { shipment } = await makeBookedOrder();

    const result = await signedPost("manual", {
      eventId: "evt-status-1",
      type: "shipment.in_transit",
      trackingNumber: shipment.trackingNumber,
    });
    expect(result).toEqual({ outcome: "processed", eventId: "evt-status-1" });

    const after = await Shipment.findById(shipment.id).lean();
    expect(after?.status).toBe("in_transit");
    const last = after?.statusHistory.at(-1);
    expect(last).toMatchObject({
      status: "in_transit",
      byName: "manual webhook",
    });
    expect(last?.note).toContain("manual event evt-status-1");

    const event = await WebhookEvent.findOne({
      provider: "manual",
      eventId: "evt-status-1",
    }).lean();
    expect(event?.status).toBe("processed");
    expect(event?.shipment?.toString()).toBe(shipment.id);
    expect(event?.processedAt).toBeInstanceOf(Date);
  });

  it("acknowledges a redelivery as a duplicate without re-running it", async () => {
    const { shipment } = await makeBookedOrder();
    const body = {
      eventId: "evt-dup-1",
      type: "shipment.in_transit",
      trackingNumber: shipment.trackingNumber,
    };

    const first = await signedPost("manual", body);
    expect(first.outcome).toBe("processed");

    const second = await signedPost("manual", body);
    expect(second.outcome).toBe("duplicate");

    const after = await Shipment.findById(shipment.id).lean();
    // Exactly one transition: the duplicate must not append history.
    expect(after?.statusHistory).toHaveLength(2); // booked + in_transit
    expect(await WebhookEvent.countDocuments({ eventId: "evt-dup-1" })).toBe(1);
  });

  it("dedupes anonymous bodies by their payload hash", async () => {
    const { shipment } = await makeBookedOrder();
    const raw = JSON.stringify({
      type: "shipment.in_transit",
      trackingNumber: shipment.trackingNumber,
    });

    const first = await signedPost("manual", raw);
    expect(first.outcome).toBe("processed");
    expect(first.eventId).toBe(anonymousEventId(raw));

    const second = await signedPost("manual", raw);
    expect(second.outcome).toBe("duplicate");
  });

  it("walks a COD shipment to delivered and collects the settlement", async () => {
    const { order, shipment } = await makeBookedOrder();

    // The booking opened the settlement for this COD order.
    const opened = await CodSettlement.findOne({ order: order.id }).lean();
    expect(opened).toMatchObject({
      status: "open",
      amount: 160,
      orderNumber: order.orderNumber,
    });

    for (const [index, status] of [
      "in_transit",
      "out_for_delivery",
      "delivered",
    ].entries()) {
      const result = await signedPost("manual", {
        eventId: `evt-walk-${index}`,
        type: `shipment.${status}`,
        trackingNumber: shipment.trackingNumber,
      });
      expect(result.outcome).toBe("processed");
    }

    const after = await Shipment.findById(shipment.id).lean();
    expect(after?.status).toBe("delivered");
    expect(after?.deliveredAt).toBeInstanceOf(Date);

    const settlement = await CodSettlement.findOne({ order: order.id }).lean();
    expect(settlement?.status).toBe("collected");
    expect(settlement?.collectedAt).toBeInstanceOf(Date);
    expect(settlement?.history.at(-1)).toMatchObject({
      status: "collected",
      byName: "manual webhook",
    });
  });

  it("collects the settlement when staff delivers the shipment", async () => {
    const { order, shipment } = await makeBookedOrder();

    for (const status of ["in_transit", "out_for_delivery", "delivered"]) {
      await updateShipmentStatus(
        shipment.id,
        setShipmentStatusSchema.parse({ status }),
        superAdminActor(),
      );
    }

    const settlement = await CodSettlement.findOne({ order: order.id }).lean();
    expect(settlement?.status).toBe("collected");
    expect(settlement?.history.at(-1)).toMatchObject({
      status: "collected",
      byName: "Super Admin",
    });
  });

  it("ignores an event whose tracking number matches no shipment", async () => {
    const result = await signedPost("manual", {
      eventId: "evt-unknown-tracking",
      type: "shipment.in_transit",
      trackingNumber: "NOPE-999",
    });

    expect(result.outcome).toBe("ignored");
    expect(result.reason).toContain("no manual shipment");

    const event = await WebhookEvent.findOne({
      eventId: "evt-unknown-tracking",
    }).lean();
    expect(event?.status).toBe("ignored");
    expect(event?.error).toContain("NOPE-999");
  });

  it("stores an unknown event type without guessing what it means", async () => {
    const { shipment } = await makeBookedOrder();

    const result = await signedPost("manual", {
      eventId: "evt-weird",
      type: "shipment.exploded",
      trackingNumber: shipment.trackingNumber,
    });

    expect(result.outcome).toBe("ignored");
    expect(result.reason).toContain('unknown event type "shipment.exploded"');

    // The shipment is untouched — no vocabulary guessing, ever.
    const after = await Shipment.findById(shipment.id).lean();
    expect(after?.status).toBe("booked");
    expect(await WebhookEvent.findOne({ eventId: "evt-weird" }).lean())
      .toMatchObject({ status: "ignored", type: "shipment.exploded" });
  });

  it("ignores an event that would make an illegal jump", async () => {
    const { shipment } = await makeBookedOrder();

    // booked → delivered skips every intermediate state.
    const result = await signedPost("manual", {
      eventId: "evt-illegal",
      type: "shipment.delivered",
      trackingNumber: shipment.trackingNumber,
    });

    expect(result.outcome).toBe("ignored");
    expect(result.reason).toContain("cannot move shipment from booked to delivered");

    const after = await Shipment.findById(shipment.id).lean();
    expect(after?.status).toBe("booked");
    expect(after?.deliveredAt).toBeUndefined();
  });

  it("ignores a no-op event for the shipment's current status", async () => {
    const { shipment } = await makeBookedOrder();

    const result = await signedPost("manual", {
      eventId: "evt-noop",
      type: "shipment.booked",
      trackingNumber: shipment.trackingNumber,
    });

    expect(result.outcome).toBe("ignored");
    expect(result.reason).toContain("already booked");
  });

  it("supports status-change events that carry the status in the body", async () => {
    const { shipment } = await makeBookedOrder();

    const result = await signedPost("manual", {
      eventId: "evt-status-field",
      type: "shipment.status_changed",
      status: "in_transit",
      trackingNumber: shipment.trackingNumber,
    });
    expect(result.outcome).toBe("processed");

    // …and rejects the same shape when the status field is missing.
    const missing = await signedPost("manual", {
      eventId: "evt-status-missing",
      type: "shipment.status_changed",
      trackingNumber: shipment.trackingNumber,
    });
    expect(missing.outcome).toBe("ignored");
    expect(missing.reason).toContain("carries no status field");
  });

  it("moves the shipment to failed and notifies staff", async () => {
    const { shipment } = await makeBookedOrder();

    const result = await signedPost("manual", {
      eventId: "evt-failed-1",
      type: "shipment.delivery_failed",
      trackingNumber: shipment.trackingNumber,
    });
    expect(result.outcome).toBe("processed");

    const after = await Shipment.findById(shipment.id).lean();
    expect(after?.status).toBe("failed");

    const notifications = await Notification.find({ type: "delivery_failed" })
      .lean();
    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications[0].metadata).toMatchObject({
      trackingNumber: shipment.trackingNumber,
      provider: "manual",
    });
  });

  it("rejects a wrong signing secret with 401 and stores nothing", async () => {
    const { shipment } = await makeBookedOrder();

    const error = await rejection(
      signedPost(
        "manual",
        {
          eventId: "evt-bad-secret",
          type: "shipment.in_transit",
          trackingNumber: shipment.trackingNumber,
        },
        { secret: "not-the-secret" },
      ),
    );

    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
    expect(await WebhookEvent.countDocuments()).toBe(0);

    const after = await Shipment.findById(shipment.id).lean();
    expect(after?.status).toBe("booked");
  });

  it("rejects a request with no signature headers at all", async () => {
    const { shipment } = await makeBookedOrder();

    const error = await rejection(
      signedPost(
        "manual",
        {
          eventId: "evt-unsigned",
          type: "shipment.in_transit",
          trackingNumber: shipment.trackingNumber,
        },
        { omitSignature: true, omitTimestamp: true },
      ),
    );

    expect(error.statusCode).toBe(401);
    expect(await WebhookEvent.countDocuments()).toBe(0);
  });

  it("answers 404 for an unregistered provider", async () => {
    const error = await rejection(
      signedPost("not-a-courier", { eventId: "evt-404", type: "shipment.in_transit" }),
    );
    expect(error.statusCode).toBe(404);
    expect(await WebhookEvent.countDocuments()).toBe(0);
  });

  it("stores a malformed body as failed and answers 400", async () => {
    const raw = "not-json{";
    const error = await rejection(signedPost("manual", raw));

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("not valid JSON");

    const event = await WebhookEvent.findOne({
      provider: "manual",
      eventId: anonymousEventId(raw),
    }).lean();
    expect(event?.status).toBe("failed");
    expect(event?.error).toContain("not valid JSON");
    expect(event?.payload).toBe(raw);
  });

  it("reprocesses a row left in `received` (crash recovery)", async () => {
    const { shipment } = await makeBookedOrder();
    const body = JSON.stringify({
      eventId: "evt-crash-1",
      type: "shipment.in_transit",
      trackingNumber: shipment.trackingNumber,
    });

    // Simulate a crash after the claim: the row exists, nothing applied.
    await WebhookEvent.create({
      provider: "manual",
      eventId: "evt-crash-1",
      type: "shipment.in_transit",
      payload: JSON.parse(body),
      status: "received",
      receivedAt: new Date(),
    });

    const result = await signedPost("manual", body);
    expect(result.outcome).toBe("processed");

    const after = await Shipment.findById(shipment.id).lean();
    expect(after?.status).toBe("in_transit");
    expect(
      await WebhookEvent.findOne({ eventId: "evt-crash-1" }).lean(),
    ).toMatchObject({ status: "processed" });
  });
});

/* ------------------------------------------------------------------ */
/* Admin list                                                          */
/* ------------------------------------------------------------------ */

describe("listWebhookEvents", () => {
  it("filters by status, searches by q and paginates", async () => {
    const { shipment } = await makeBookedOrder();

    await signedPost("manual", {
      eventId: "evt-list-processed",
      type: "shipment.in_transit",
      trackingNumber: shipment.trackingNumber,
    });
    await signedPost("manual", {
      eventId: "evt-list-ignored",
      type: "shipment.exploded",
      trackingNumber: shipment.trackingNumber,
    });

    const all = await listWebhookEvents(listWebhookEventsQuerySchema.parse({}));
    expect(all.meta.total).toBe(2);
    expect(all.items.map((item) => item.eventId).sort()).toEqual([
      "evt-list-ignored",
      "evt-list-processed",
    ]);

    const ignored = await listWebhookEvents(
      listWebhookEventsQuerySchema.parse({ status: "ignored" }),
    );
    expect(ignored.meta.total).toBe(1);
    expect(ignored.items[0]).toMatchObject({
      eventId: "evt-list-ignored",
      status: "ignored",
    });
    expect(ignored.items[0].error).toContain("unknown event type");

    const searched = await listWebhookEvents(
      listWebhookEventsQuerySchema.parse({ q: "evt-list-processed" }),
    );
    expect(searched.meta.total).toBe(1);
    expect(searched.items[0].eventId).toBe("evt-list-processed");

    const paged = await listWebhookEvents(
      listWebhookEventsQuerySchema.parse({ limit: 1, page: 2 }),
    );
    expect(paged.items).toHaveLength(1);
    expect(paged.meta).toMatchObject({ total: 2, page: 2, totalPages: 2 });
  });
});

/* ------------------------------------------------------------------ */
/* RBAC                                                                */
/* ------------------------------------------------------------------ */

describe("webhook events RBAC", () => {
  it("lets a moderator with courier:view read and blocks everyone else", async () => {
    signIn(fx.viewerId, "moderator");
    await expect(requirePermission("courier", "view")).resolves.toBeTruthy();

    signIn(fx.outsiderId, "moderator");
    const error = await rejection(requirePermission("courier", "view"));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
  });

  it("requires a session at all", async () => {
    sessionState.user = null;
    const error = await rejection(requirePermission("courier", "view"));
    expect(error.statusCode).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
/* Query schema                                                        */
/* ------------------------------------------------------------------ */

describe("listWebhookEventsQuerySchema", () => {
  it("applies defaults and rejects unknown statuses", () => {
    const parsed = listWebhookEventsQuerySchema.parse({});
    expect(parsed).toMatchObject({ status: "all", page: 1 });
    expect(listWebhookEventsQuerySchema.safeParse({ status: "bogus" }).success)
      .toBe(false);
    expect(
      listWebhookEventsQuerySchema.safeParse({ page: "0" }).success,
    ).toBe(false);
  });
});

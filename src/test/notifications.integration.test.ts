import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { PAGINATION } from "@/config/constants";
import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, NotFoundError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission, type AuthContext } from "@/lib/auth/guards";
import {
  listNotificationsQuerySchema,
  parseNotificationsQuery,
} from "@/lib/validations/notification.schema";
import { createOrderSchema } from "@/lib/validations/order.schema";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Counter } from "@/models/Counter";
import { Notification } from "@/models/Notification";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Review } from "@/models/Review";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notifyStaff,
  unreadCount,
} from "@/services/notifications.service";
import { placeOrder } from "@/services/orders.service";
import { createReview } from "@/services/reviews.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 8 integration tests: staff notifications.
 *
 * The contracts under test:
 * - `notifyStaff` fans one event out to Super Admins and moderators
 *   holding `notifications:view` only — never customers, never mods
 *   without the permission — and never throws;
 * - reads are strictly per-owner (someone else's row is a 404) with
 *   honest pagination and an unread filter;
 * - mark-read is idempotent; mark-all touches only the caller's rows;
 * - the real service hooks fire from committed business events
 *   (placeOrder → order_placed + low_stock, createReview →
 *   review_pending);
 * - the RBAC matrix runs through the real `requirePermission()` guard
 *   the routes execute.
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
  superAdminId: string;
  notifModId: string;
  productsModId: string;
  customerId: string;
  categoryId: string;
  productId: string;
}

let fx: Fixtures;

let seq = 0;

const customerActor: AuthContext = {
  id: "",
  name: "Notif Customer",
  email: "notif-customer@shopszoo.test",
  role: "customer",
  permissions: [],
  isBlocked: false,
};

const address = {
  fullName: "Notif Buyer",
  phone: "01712-345678",
  addressLine1: "12 Green Road",
  city: "Dhaka",
  district: "Dhaka",
  country: "Bangladesh",
};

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

/** Inserts a notification for one recipient with deterministic timing. */
async function makeNotification(
  recipient: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const doc = await Notification.create({
    recipient,
    type: "order_placed",
    title: "Fixture notification",
    metadata: {},
    ...overrides,
  });
  return doc._id.toString();
}

/** Creates a fresh published product (placement consumes its stock). */
async function makeProduct(overrides: Record<string, unknown> = {}): Promise<string> {
  seq += 1;
  const doc = await Product.create({
    name: `Notif Gadget ${seq}`,
    slug: `notif-gadget-${seq}`,
    description: "Fixture for the notification suite",
    category: fx.categoryId,
    price: 100,
    stock: 10,
    status: "published",
    ...overrides,
  });
  return doc._id.toString();
}

/** Puts `qty` of a product into the customer's cart. */
async function fillCart(product: string, qty: number): Promise<void> {
  await Cart.updateOne(
    { ownerKind: "user", ownerKey: customerActor.id },
    {
      $set: {
        items: [{ product, qty, addedAt: new Date() }],
      },
      $setOnInsert: { ownerKind: "user", ownerKey: customerActor.id },
    },
    { upsert: true },
  );
}

function orderInput(overrides: Record<string, unknown> = {}) {
  return createOrderSchema.parse({ shippingAddress: address, ...overrides });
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
    Notification.deleteMany({}),
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Counter.deleteMany({}),
    Product.deleteMany({}),
    Category.deleteMany({}),
    Review.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
  ]);

  await Promise.all([Notification.init(), Order.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const [superAdminRole, modRole, customerRole] = await Promise.all([
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
    Role.create({ key: "customer", name: "Customer" }),
  ]);

  const [superAdmin, notifMod, productsMod, customer] = await Promise.all([
    User.create({
      name: "Super Admin",
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: superAdminRole._id,
    }),
    User.create({
      name: "Notification Viewer",
      email: "notif-mod@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["notifications:view"],
    }),
    User.create({
      name: "Products Moderator",
      email: "products-mod@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:view"],
    }),
    User.create({
      name: "Notif Customer",
      email: "notif-customer@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
  ]);

  const product = await Product.create({
    name: "Notifiable Gadget",
    slug: "notifiable-gadget",
    description: "Reviewed and ordered in the hook tests",
    category: category._id,
    price: 100,
    stock: 10,
    status: "published",
  });

  fx = {
    superAdminId: superAdmin._id.toString(),
    notifModId: notifMod._id.toString(),
    productsModId: productsMod._id.toString(),
    customerId: customer._id.toString(),
    categoryId: category._id.toString(),
    productId: product._id.toString(),
  };

  customerActor.id = fx.customerId;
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
    Notification.deleteMany({}),
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Review.deleteMany({}),
  ]);
  // Placement consumes stock by design — restore the baseline.
  await Product.updateMany({}, { $set: { stock: 10 } });
});

/* ------------------------------------------------------------------ */
/* notifyStaff                                                         */
/* ------------------------------------------------------------------ */

describe("notifyStaff", () => {
  it("fans out one row per entitled staff account only", async () => {
    await notifyStaff({
      type: "order_placed",
      title: "New order SZ-F000001",
      body: "1 item · ৳100 · cash on delivery",
      link: "/dashboard/orders/x",
      metadata: { orderNumber: "SZ-F000001" },
    });

    const rows = await Notification.find({}).lean();
    // Super Admin + the notifications:view moderator — never the
    // products-only moderator, never the customer.
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => String(row.recipient)).sort()).toEqual(
      [fx.superAdminId, fx.notifModId].sort(),
    );
  });

  it("stores the payload and starts unread", async () => {
    await notifyStaff({
      type: "review_pending",
      title: "New 5-star review for Notifiable Gadget",
      body: "Great!",
      link: "/dashboard/reviews",
      metadata: { rating: 5 },
    });

    const row = await Notification.findOne({ type: "review_pending" }).lean();
    expect(row).not.toBeNull();
    expect(row).toMatchObject({
      title: "New 5-star review for Notifiable Gadget",
      body: "Great!",
      link: "/dashboard/reviews",
      read: false,
    });
    expect(row?.metadata).toMatchObject({ rating: 5 });
    expect(row?.createdAt).toBeInstanceOf(Date);
  });

  it("never throws when the insert fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const insertSpy = vi
      .spyOn(Notification, "insertMany")
      .mockRejectedValueOnce(new Error("database gone"));

    try {
      await expect(
        notifyStaff({ type: "order_placed", title: "Should not land" }),
      ).resolves.toBeUndefined();

      expect(await Notification.countDocuments({})).toBe(0);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      insertSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});

/* ------------------------------------------------------------------ */
/* listNotifications                                                   */
/* ------------------------------------------------------------------ */

describe("listNotifications", () => {
  it("returns only the viewer's rows, newest first", async () => {
    await makeNotification(fx.superAdminId, {
      title: "Older",
      createdAt: new Date(Date.now() - 60_000),
    });
    await makeNotification(fx.superAdminId, { title: "Newest" });
    await makeNotification(fx.notifModId, { title: "Someone else's" });

    const { items, meta } = await listNotifications(
      fx.superAdminId,
      listNotificationsQuerySchema.parse({}),
    );

    expect(meta.total).toBe(2);
    expect(items.map((row) => row.title)).toEqual(["Newest", "Older"]);
    expect(items.every((row) => row.read === false)).toBe(true);
  });

  it("filters to unread rows", async () => {
    await makeNotification(fx.superAdminId, { title: "Unread one" });
    await makeNotification(fx.superAdminId, { title: "Unread two" });
    await makeNotification(fx.superAdminId, { title: "Read one", read: true });

    const unread = await listNotifications(
      fx.superAdminId,
      listNotificationsQuerySchema.parse({ status: "unread" }),
    );
    expect(unread.meta.total).toBe(2);
    expect(unread.items.map((row) => row.title).sort()).toEqual([
      "Unread one",
      "Unread two",
    ]);

    const all = await listNotifications(
      fx.superAdminId,
      listNotificationsQuerySchema.parse({ status: "all" }),
    );
    expect(all.meta.total).toBe(3);
  });

  it("paginates with honest meta", async () => {
    await makeNotification(fx.superAdminId, { title: "One" });
    await makeNotification(fx.superAdminId, { title: "Two" });
    await makeNotification(fx.superAdminId, { title: "Three" });

    const page1 = await listNotifications(
      fx.superAdminId,
      listNotificationsQuerySchema.parse({ page: 1, limit: 2 }),
    );
    const page2 = await listNotifications(
      fx.superAdminId,
      listNotificationsQuerySchema.parse({ page: 2, limit: 2 }),
    );

    expect(page1.items).toHaveLength(2);
    expect(page1.meta.hasNextPage).toBe(true);
    expect(page2.items).toHaveLength(1);
    expect(page2.meta.hasNextPage).toBe(false);
    expect(page2.meta.hasPrevPage).toBe(true);
    expect(page1.meta.total).toBe(3);
  });

  it("answers an empty inbox honestly", async () => {
    const { items, meta } = await listNotifications(
      fx.superAdminId,
      listNotificationsQuerySchema.parse({}),
    );
    expect(items).toHaveLength(0);
    expect(meta.total).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* markNotificationRead                                                */
/* ------------------------------------------------------------------ */

describe("markNotificationRead", () => {
  it("marks the viewer's own row as read", async () => {
    const id = await makeNotification(fx.superAdminId, { title: "Mine" });

    const view = await markNotificationRead(fx.superAdminId, id);
    expect(view.read).toBe(true);
    expect(view.title).toBe("Mine");

    const stored = await Notification.findById(id).lean();
    expect(stored?.read).toBe(true);
  });

  it("answers 404 for another user's row", async () => {
    const id = await makeNotification(fx.notifModId, { title: "Theirs" });

    const error = await rejection(markNotificationRead(fx.superAdminId, id));
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);

    // The foreign row stays unread — a probe changed nothing.
    const stored = await Notification.findById(id).lean();
    expect(stored?.read).toBe(false);
  });

  it("answers 404 for an unknown id", async () => {
    const error = await rejection(
      markNotificationRead(fx.superAdminId, "000000000000000000000001"),
    );
    expect(error.statusCode).toBe(404);
  });

  it("is idempotent", async () => {
    const id = await makeNotification(fx.superAdminId);

    const first = await markNotificationRead(fx.superAdminId, id);
    const second = await markNotificationRead(fx.superAdminId, id);

    expect(first.read).toBe(true);
    expect(second.read).toBe(true);
    expect(await Notification.countDocuments({ _id: id, read: true })).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* markAllNotificationsRead + unreadCount                              */
/* ------------------------------------------------------------------ */

describe("markAllNotificationsRead", () => {
  it("marks only the caller's unread rows", async () => {
    await makeNotification(fx.superAdminId, { title: "A1" });
    await makeNotification(fx.superAdminId, { title: "A2" });
    await makeNotification(fx.superAdminId, { title: "A3", read: true });
    await makeNotification(fx.notifModId, { title: "B1" });

    const updated = await markAllNotificationsRead(fx.superAdminId);
    expect(updated).toBe(2);

    expect(await unreadCount(fx.superAdminId)).toBe(0);
    // The moderator's row is untouched.
    expect(await unreadCount(fx.notifModId)).toBe(1);
  });
});

describe("unreadCount", () => {
  it("counts only the caller's unread rows", async () => {
    await makeNotification(fx.superAdminId);
    await makeNotification(fx.superAdminId);
    await makeNotification(fx.superAdminId, { read: true });
    await makeNotification(fx.notifModId);

    expect(await unreadCount(fx.superAdminId)).toBe(2);
    expect(await unreadCount(fx.notifModId)).toBe(1);
    expect(await unreadCount(fx.productsModId)).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Service hooks — real business events create real notifications      */
/* ------------------------------------------------------------------ */

describe("event hooks", () => {
  it("placeOrder notifies staff with order_placed", async () => {
    const productId = await makeProduct({ stock: 10 });
    await fillCart(productId, 1);

    const order = await placeOrder(customerActor, orderInput());

    // Staff fan-out only — the customer's own `order_placed` receipt
    // (Phase 15) is asserted in account-notifications.integration.
    const placed = await Notification.find({
      type: "order_placed",
      recipient: { $in: [fx.superAdminId, fx.notifModId] },
    }).lean();
    expect(placed).toHaveLength(2); // super admin + notifications:view mod
    expect(placed.map((row) => String(row.recipient)).sort()).toEqual(
      [fx.superAdminId, fx.notifModId].sort(),
    );

    const adminRow = placed.find((row) => String(row.recipient) === fx.superAdminId);
    expect(adminRow?.title).toContain(order.orderNumber);
    expect(adminRow?.link).toBe(`/dashboard/orders/${order.id}`);
    expect(adminRow?.metadata).toMatchObject({ orderNumber: order.orderNumber });

    // Stock 10 → 9 after the order: well above the threshold.
    expect(await Notification.countDocuments({ type: "low_stock" })).toBe(0);
  });

  it("placeOrder fires low_stock when a line drops to the threshold", async () => {
    const productId = await makeProduct({ stock: 6 });
    await fillCart(productId, 1);

    const order = await placeOrder(customerActor, orderInput());

    // Staff rows only — Phase 15 also writes the customer a receipt.
    expect(
      await Notification.countDocuments({
        type: "order_placed",
        recipient: { $in: [fx.superAdminId, fx.notifModId] },
      }),
    ).toBe(2);

    const lowStock = await Notification.find({ type: "low_stock" }).lean();
    expect(lowStock).toHaveLength(2);
    expect(lowStock[0]?.title).toContain("Low stock");
    expect(lowStock[0]?.body).toContain("Only 5 units left");
    expect(lowStock[0]?.body).toContain(order.orderNumber);
    expect(lowStock[0]?.metadata).toMatchObject({ stock: 5 });
  });

  it("createReview notifies staff with review_pending", async () => {
    // The delivered purchase that makes the review eligible.
    await Order.create({
      orderNumber: "SZ-N000001",
      user: fx.customerId,
      items: [
        {
          product: fx.productId,
          name: "Notifiable Gadget",
          slug: "notifiable-gadget",
          price: 100,
          qty: 1,
        },
      ],
      subtotal: 100,
      shippingFee: 0,
      total: 100,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: address,
      statusHistory: [],
    });

    await createReview(fx.customerId, fx.productId, {
      rating: 5,
      body: "Excellent, would buy again.",
    });

    const rows = await Notification.find({ type: "review_pending" }).lean();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.title).toContain("5-star review for Notifiable Gadget");
    expect(rows[0]?.link).toBe("/dashboard/reviews");
    expect(rows[0]?.metadata).toMatchObject({ rating: 5, productId: fx.productId });
  });
});

/* ------------------------------------------------------------------ */
/* Query schema (the route's strict parse + the page's lenient parse)  */
/* ------------------------------------------------------------------ */

describe("notification query schema", () => {
  it("defaults to the full, first page", () => {
    const parsed = listNotificationsQuerySchema.parse({});
    expect(parsed.status).toBe("all");
    expect(parsed.page).toBe(PAGINATION.DEFAULT_PAGE);
    expect(parsed.limit).toBe(PAGINATION.DEFAULT_LIMIT);
    expect(listNotificationsQuerySchema.parse({ status: "unread" }).status).toBe(
      "unread",
    );
  });

  it("rejects invalid params strictly", () => {
    expect(() => listNotificationsQuerySchema.parse({ status: "everything" })).toThrow();
    expect(() => listNotificationsQuerySchema.parse({ page: "0" })).toThrow();
    expect(() => listNotificationsQuerySchema.parse({ page: "abc" })).toThrow();
    expect(() => listNotificationsQuerySchema.parse({ limit: "9999" })).toThrow();
  });

  it("falls back leniently on the page", () => {
    expect(parseNotificationsQuery({}).status).toBe("all");
    expect(parseNotificationsQuery({ status: "unread" }).status).toBe("unread");
    expect(parseNotificationsQuery({ status: "bogus" }).status).toBe("all");
    expect(parseNotificationsQuery({ page: "-4" }).page).toBe(PAGINATION.DEFAULT_PAGE);
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the routes run)                 */
/* ------------------------------------------------------------------ */

describe("notification RBAC guards", () => {
  it("lets a super admin read the inbox", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("notifications", "view")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
  });

  it("lets a moderator holding notifications:view read it", async () => {
    signIn(fx.notifModId, "moderator", "Notification Viewer");
    await expect(requirePermission("notifications", "view")).resolves.toMatchObject({
      id: fx.notifModId,
    });
  });

  it("denies a moderator without the permission", async () => {
    signIn(fx.productsModId, "moderator", "Products Moderator");

    const error = await rejection(requirePermission("notifications", "view"));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("notifications:view");
  });

  it("denies customers outright", async () => {
    signIn(fx.customerId, "customer", "Notif Customer");

    const error = await rejection(requirePermission("notifications", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("notifications", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

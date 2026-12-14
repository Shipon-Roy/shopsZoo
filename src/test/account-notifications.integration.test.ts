import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, NotFoundError, UnauthorizedError } from "@/lib/errors/api-error";
import { requireAuth, type AuthContext } from "@/lib/auth/guards";
import { createOrderSchema, setOrderStatusSchema } from "@/lib/validations/order.schema";
import { setReviewStatusSchema } from "@/lib/validations/review.schema";
import { NOTIFICATION_TYPES, Notification } from "@/models/Notification";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Counter } from "@/models/Counter";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Review } from "@/models/Review";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import {
  NOTIFICATION_FALLBACK_ICON,
  NOTIFICATION_ICONS,
  NOTIFICATION_LABELS,
} from "@/lib/notification-display";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notifyUser,
  unreadCount,
  type NotificationType,
} from "@/services/notifications.service";
import { cancelOrder, placeOrder } from "@/services/orders.service";
import { updateOrderStatus } from "@/services/orders-admin.service";
import { setReviewStatus } from "@/services/reviews-admin.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 15 integration tests: the customer notification surface.
 *
 * The contracts under test:
 * - `notifyUser` writes exactly one row for exactly one account,
 *   carries the payload, and never throws (a bad recipient id logs and
 *   resolves);
 * - the real service hooks fire from committed business events:
 *   placeOrder → order_placed receipt, staff status moves → the
 *   matching customer row with a storefront link, customer cancel →
 *   order_cancelled, review verdicts → the author;
 * - reads stay strictly per-owner through the same service functions
 *   the account routes call, and `requireAuth()` (the guard every
 *   `/api/account/notifications` route runs) answers 401 signed out;
 * - the shared label/icon maps stay exhaustive over the type enum.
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
  customerId: string;
  otherId: string;
  adminId: string;
  categoryId: string;
  productId: string;
}

let fx: Fixtures;

let seq = 0;

const customerActor: AuthContext = {
  id: "",
  name: "Inbox Customer",
  email: "inbox-customer@shopszoo.test",
  role: "customer",
  permissions: [],
  isBlocked: false,
};

const staffActor: AuthContext = {
  id: "",
  name: "Super Admin",
  email: "admin@shopszoo.test",
  role: "super_admin",
  permissions: [],
  isBlocked: false,
};

const address = {
  fullName: "Inbox Buyer",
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

/** Creates a fresh published product (placement consumes its stock). */
async function makeProduct(overrides: Record<string, unknown> = {}): Promise<string> {
  seq += 1;
  const doc = await Product.create({
    name: `Inbox Gadget ${seq}`,
    slug: `inbox-gadget-${seq}`,
    description: "Fixture for the customer notification suite",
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
      $set: { items: [{ product, qty, addedAt: new Date() }] },
      $setOnInsert: { ownerKind: "user", ownerKey: customerActor.id },
    },
    { upsert: true },
  );
}

function orderInput(overrides: Record<string, unknown> = {}) {
  return createOrderSchema.parse({ shippingAddress: address, ...overrides });
}

/** The customer's own rows of one type, newest first. */
async function customerRows(
  type: NotificationType,
  recipient = customerActor.id,
): Promise<Array<Record<string, unknown>>> {
  return Notification.find({ type, recipient })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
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
    name: "Inbox Gadgets",
    slug: "inbox-gadgets",
    sortOrder: 1,
  });

  const [superAdminRole, customerRole] = await Promise.all([
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "customer", name: "Customer" }),
  ]);

  const [admin, customer, other] = await Promise.all([
    User.create({
      name: "Super Admin",
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: superAdminRole._id,
    }),
    User.create({
      name: "Inbox Customer",
      email: "inbox-customer@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
    User.create({
      name: "Other Customer",
      email: "other-customer@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
  ]);

  fx = {
    customerId: customer._id.toString(),
    otherId: other._id.toString(),
    adminId: admin._id.toString(),
    categoryId: category._id.toString(),
    productId: "",
  };

  customerActor.id = fx.customerId;
  staffActor.id = fx.adminId;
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
    Counter.deleteMany({}),
  ]);
  // Placement consumes stock by design — restore the baseline.
  await Product.updateMany({}, { $set: { stock: 10 } });
});

/* ------------------------------------------------------------------ */
/* notifyUser                                                          */
/* ------------------------------------------------------------------ */

describe("notifyUser", () => {
  it("writes exactly one row for exactly the target account", async () => {
    await notifyUser(fx.customerId, {
      type: "order_confirmed",
      title: "Order confirmed",
      body: "We've confirmed your order SZ-X000001.",
      link: "/orders/SZ-X000001",
      metadata: { orderNumber: "SZ-X000001" },
    });

    const all = await Notification.find({}).lean();
    expect(all).toHaveLength(1);

    const row = all[0];
    expect(String(row?.recipient)).toBe(fx.customerId);
    expect(row?.type).toBe("order_confirmed");
    expect(row?.title).toBe("Order confirmed");
    expect(row?.body).toContain("SZ-X000001");
    expect(row?.link).toBe("/orders/SZ-X000001");
    expect(row?.read).toBe(false);
    expect(row?.metadata).toMatchObject({ orderNumber: "SZ-X000001" });

    // And nobody else was written to.
    expect(await Notification.countDocuments({ recipient: fx.otherId })).toBe(0);
    expect(await Notification.countDocuments({ recipient: fx.adminId })).toBe(0);
  });

  it("never throws when the insert fails", async () => {
    // Not a valid ObjectId — the insert throws a CastError internally.
    await expect(
      notifyUser("not-an-objectid", { type: "order_placed", title: "Should not land" }),
    ).resolves.toBeUndefined();

    expect(await Notification.countDocuments({})).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Event hooks — order lifecycle                                       */
/* ------------------------------------------------------------------ */

describe("order lifecycle hooks", () => {
  it("placeOrder files an order_placed receipt for the buyer", async () => {
    const productId = await makeProduct();
    await fillCart(productId, 1);

    const order = await placeOrder(customerActor, orderInput());

    const rows = await customerRows("order_placed");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toContain(order.orderNumber);
    expect(rows[0]?.link).toBe(`/orders/${order.orderNumber}`);
    expect(rows[0]?.metadata).toMatchObject({ orderNumber: order.orderNumber });
    expect(rows[0]?.read).toBe(false);
  });

  it("staff status moves land in the customer's inbox with storefront links", async () => {
    const productId = await makeProduct();
    await fillCart(productId, 1);
    const order = await placeOrder(customerActor, orderInput());

    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "confirmed" }),
      staffActor,
    );

    const confirmed = await customerRows("order_confirmed");
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.link).toBe(`/orders/${order.orderNumber}`);
    expect(confirmed[0]?.metadata).toMatchObject({
      from: "pending",
      to: "confirmed",
    });

    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "processing" }),
      staffActor,
    );
    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "shipped" }),
      staffActor,
    );
    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "delivered" }),
      staffActor,
    );

    for (const type of [
      "order_processing",
      "order_shipped",
      "order_delivered",
    ] as const) {
      const rows = await customerRows(type);
      expect(rows, `expected a customer ${type} row`).toHaveLength(1);
      expect(rows[0]?.link).toBe(`/orders/${order.orderNumber}`);
    }
  });

  it("a customer cancel files their own order_cancelled row", async () => {
    const productId = await makeProduct();
    await fillCart(productId, 1);
    const order = await placeOrder(customerActor, orderInput());

    await cancelOrder(customerActor, order.id);

    const rows = await customerRows("order_cancelled");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.link).toBe(`/orders/${order.orderNumber}`);
    expect(rows[0]?.metadata).toMatchObject({ by: "customer" });
  });

  it("a staff cancel also reaches the customer", async () => {
    const productId = await makeProduct();
    await fillCart(productId, 1);
    const order = await placeOrder(customerActor, orderInput());

    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "cancelled", note: "Out of stock" }),
      staffActor,
    );

    const rows = await customerRows("order_cancelled");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Order cancelled");
    expect(rows[0]?.body).toContain("Out of stock");
  });
});

/* ------------------------------------------------------------------ */
/* Event hooks — review verdicts                                       */
/* ------------------------------------------------------------------ */

describe("review moderation hooks", () => {
  /** A delivered purchase plus the author's pending review. */
  async function makeReview(): Promise<string> {
    const product = await makeProduct();
    const order = await Order.create({
      orderNumber: `SZ-V${String(seq).padStart(6, "0")}`,
      user: fx.customerId,
      items: [
        { product, name: "Inbox Gadget", slug: `inbox-gadget-${seq}`, price: 100, qty: 1 },
      ],
      subtotal: 100,
      shippingFee: 0,
      total: 100,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: address,
      statusHistory: [],
    });

    const review = await Review.create({
      user: fx.customerId,
      product,
      order: order._id,
      rating: 5,
      body: "Excellent, would buy again.",
      status: "pending",
    });

    return review._id.toString();
  }

  it("notifies the author when a review is approved", async () => {
    const reviewId = await makeReview();

    await setReviewStatus(
      reviewId,
      setReviewStatusSchema.parse({ status: "approved" }),
      staffActor,
    );

    const rows = await customerRows("review_approved");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Your review is live");
    expect(rows[0]?.link).toMatch(/^\/products\//);
    expect(rows[0]?.metadata).toMatchObject({ reviewId, status: "approved" });
  });

  it("notifies the author when a review is rejected", async () => {
    const reviewId = await makeReview();

    await setReviewStatus(
      reviewId,
      setReviewStatusSchema.parse({ status: "rejected", note: "Spam" }),
      staffActor,
    );

    const rows = await customerRows("review_rejected");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Your review wasn't published");
    expect(rows[0]?.body).toContain("rejected");
    expect(rows[0]?.metadata).toMatchObject({ reviewId, status: "rejected" });
  });

  it("stays silent until a verdict exists", async () => {
    // Creating a review notifies staff only (`review_pending`); the
    // author hears nothing until a moderator approves or rejects.
    await makeReview();

    expect(await Notification.countDocuments({ recipient: customerActor.id })).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Read surface (the services behind /api/account/notifications)       */
/* ------------------------------------------------------------------ */

describe("customer read surface", () => {
  beforeEach(async () => {
    await notifyUser(fx.customerId, {
      type: "order_shipped",
      title: "Order shipped",
      link: "/orders/SZ-I000001",
    });
    await notifyUser(fx.otherId, {
      type: "order_shipped",
      title: "Someone else's row",
      link: "/orders/SZ-I000002",
    });
  });

  it("lists only the viewer's rows with an honest unread count", async () => {
    const list = await listNotifications(fx.customerId, {
      status: "all",
      page: 1,
      limit: 10,
    });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.title).toBe("Order shipped");
    expect(list.meta.total).toBe(1);

    expect(await unreadCount(fx.customerId)).toBe(1);
    expect(await unreadCount(fx.otherId)).toBe(1);
  });

  it("marks one own row read and 404s a foreign one", async () => {
    const list = await listNotifications(fx.customerId, {
      status: "all",
      page: 1,
      limit: 10,
    });
    const ownId = list.items[0]?.id as string;

    const marked = await markNotificationRead(fx.customerId, ownId);
    expect(marked.read).toBe(true);
    expect(await unreadCount(fx.customerId)).toBe(0);

    const foreignId = (
      await Notification.findOne({ recipient: fx.otherId }).lean()
    )?._id.toString() as string;
    const error = await rejection(markNotificationRead(fx.customerId, foreignId));
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);
  });

  it("mark-all touches only the caller's rows", async () => {
    const updated = await markAllNotificationsRead(fx.customerId);

    expect(updated).toBe(1);
    expect(await unreadCount(fx.customerId)).toBe(0);
    expect(await unreadCount(fx.otherId)).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Guards (the exact checks the account routes run)                    */
/* ------------------------------------------------------------------ */

describe("account notification guards", () => {
  it("resolves the signed-in customer through requireAuth", async () => {
    signIn(fx.customerId, "customer", "Inbox Customer");
    await expect(requireAuth()).resolves.toMatchObject({ id: fx.customerId });
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requireAuth());
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
/* Shared display maps stay exhaustive                                 */
/* ------------------------------------------------------------------ */

describe("notification display maps", () => {
  it("cover every type in the enum", () => {
    const types = [...NOTIFICATION_TYPES].sort();
    expect(Object.keys(NOTIFICATION_ICONS).sort()).toEqual(types);
    expect(Object.keys(NOTIFICATION_LABELS).sort()).toEqual(types);
    expect(NOTIFICATION_FALLBACK_ICON).toBeDefined();
  });
});

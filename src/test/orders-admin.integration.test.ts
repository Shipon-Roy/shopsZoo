import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose, { Types } from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import { ActivityLog } from "@/models/ActivityLog";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { listOrdersQuerySchema, setOrderStatusSchema } from "@/lib/validations/order.schema";
import {
  getOrderAdmin,
  listOrdersAdmin,
  updateOrderStatus,
} from "@/services/orders-admin.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover. The
// transition tests perform several sequential writes (update + audit +
// re-read), so they get a wider window than the other suites.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 5 integration tests: admin order management.
 *
 * Covers the dashboard read model (list filters, detail with account
 * contact) and the guarded write model (state-machine transitions,
 * the cancelled→`orders:cancel` permission split, restock on cancel,
 * the audit trail). Permission probes run through the real
 * `requirePermission()` guard with a mocked session, so the RBAC rules
 * asserted here are the same ones the routes execute.
 *
 * Cart/wishlist/activity rows are wiped per test; order fixtures are
 * rebuilt per test because transitions mutate them.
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
  categoryId: string;
  productId: string;
  customerId: string;
  superAdminId: string;
  /** Moderator with `orders:view` + `orders:update_status`. */
  updaterId: string;
  /** Moderator with `orders:cancel` only. */
  cancellerId: string;
  /** Moderator with no orders permissions at all. */
  strangerId: string;
}

let fx: Fixtures;

let seq = 0;

const address = {
  fullName: "Rahim Uddin",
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

/** Creates an order directly (placement itself is covered elsewhere). */
async function makeOrder(
  status: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; orderNumber: string }> {
  seq += 1;
  const orderNumber = `SZ-${String(700000 + seq).padStart(6, "0")}`;
  const doc = await Order.create({
    orderNumber,
    user: fx.customerId,
    items: [
      {
        product: fx.productId,
        name: "In Stock Gadget",
        slug: "in-stock-gadget",
        price: 100,
        qty: 2,
      },
    ],
    subtotal: 200,
    shippingFee: 60,
    total: 260,
    paymentMethod: "cod",
    status,
    shippingAddress: address,
    statusHistory: [{ status, at: new Date(), byName: "Rahim Uddin" }],
    ...overrides,
  });
  return { id: doc._id.toString(), orderNumber };
}

async function setStatus(orderId: string, status: string, note?: string) {
  return updateOrderStatus(
    orderId,
    setOrderStatusSchema.parse({ status, ...(note ? { note } : {}) }),
    {
      id: fx.superAdminId,
      name: "Super Admin",
      email: "admin@shopszoo.com",
      role: "super_admin",
      permissions: [],
      isBlocked: false,
    },
  );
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
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);

  await Promise.all([Cart.init(), Order.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const product = await Product.create({
    name: "In Stock Gadget",
    slug: "in-stock-gadget",
    description: "Fixture for the admin order suite",
    category: category._id,
    price: 100,
    stock: 8,
    soldCount: 2,
    status: "published",
  });

  const [customerRole, adminRole, modRole] = await Promise.all([
    Role.create({ key: "customer", name: "Customer" }),
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
  ]);

  const [customer, superAdmin, updater, canceller, stranger] = await Promise.all([
    User.create({
      name: "Rahim Uddin",
      email: "rahim@shopszoo.test",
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
      name: "Order Updater",
      email: "updater@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["orders:view", "orders:update_status"],
    }),
    User.create({
      name: "Order Canceller",
      email: "canceller@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["orders:cancel"],
    }),
    User.create({
      name: "Outsider Moderator",
      email: "stranger@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:view"],
    }),
  ]);

  fx = {
    categoryId: category._id.toString(),
    productId: product._id.toString(),
    customerId: customer._id.toString(),
    superAdminId: superAdmin._id.toString(),
    updaterId: updater._id.toString(),
    cancellerId: canceller._id.toString(),
    strangerId: stranger._id.toString(),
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
    Order.deleteMany({}),
    ActivityLog.deleteMany({}),
    Product.updateOne(
      { _id: fx.productId },
      { $set: { stock: 8, soldCount: 2, status: "published" } },
    ),
  ]);
});

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

describe("listOrdersAdmin", () => {
  it("lists newest first with pagination meta and account contact", async () => {
    const first = await makeOrder("pending");
    const second = await makeOrder("confirmed");

    const { items, meta } = await listOrdersAdmin(listOrdersQuerySchema.parse({}));

    expect(meta.total).toBe(2);
    expect(items.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(items[0]).toMatchObject({
      orderNumber: second.orderNumber,
      customerName: "Rahim Uddin",
      customerEmail: "rahim@shopszoo.test",
      city: "Dhaka",
      total: 260,
      itemCount: 1,
    });
  });

  it("filters by status", async () => {
    await makeOrder("pending");
    await makeOrder("shipped");
    await makeOrder("cancelled");

    const pending = await listOrdersAdmin(listOrdersQuerySchema.parse({ status: "pending" }));
    expect(pending.items).toHaveLength(1);
    expect(pending.items[0].status).toBe("pending");

    const all = await listOrdersAdmin(listOrdersQuerySchema.parse({ status: "all" }));
    expect(all.meta.total).toBe(3);
  });

  it("searches by order number, customer name and account email", async () => {
    const target = await makeOrder("pending");
    await makeOrder("confirmed");

    const byNumber = await listOrdersAdmin(
      listOrdersQuerySchema.parse({ q: target.orderNumber }),
    );
    expect(byNumber.items.map((item) => item.id)).toEqual([target.id]);

    const byName = await listOrdersAdmin(
      listOrdersQuerySchema.parse({ q: "rahim uddin" }),
    );
    expect(byName.meta.total).toBe(2); // both orders share the contact

    const byEmail = await listOrdersAdmin(
      listOrdersQuerySchema.parse({ q: "rahim@shopszoo.test" }),
    );
    expect(byEmail.meta.total).toBe(2);

    const noMatch = await listOrdersAdmin(
      listOrdersQuerySchema.parse({ q: "nobody@example.com" }),
    );
    expect(noMatch.items).toHaveLength(0);
  });

  it("treats regex metacharacters in q as literals", async () => {
    await makeOrder("pending");

    const weird = await listOrdersAdmin(listOrdersQuerySchema.parse({ q: "SZ-(1" }));
    expect(weird.items).toHaveLength(0);
  });

  it("paginates", async () => {
    for (let i = 0; i < 3; i += 1) await makeOrder("pending");

    const page1 = await listOrdersAdmin(listOrdersQuerySchema.parse({ page: 1, limit: 2 }));
    const page2 = await listOrdersAdmin(listOrdersQuerySchema.parse({ page: 2, limit: 2 }));
    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(1);
    expect(page2.meta.hasPrevPage).toBe(true);
    expect(page1.meta.hasNextPage).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Detail                                                              */
/* ------------------------------------------------------------------ */

describe("getOrderAdmin", () => {
  it("returns full detail with items, history and buyer contact", async () => {
    const order = await makeOrder("confirmed");

    const detail = await getOrderAdmin(order.id);
    expect(detail).toMatchObject({
      id: order.id,
      orderNumber: order.orderNumber,
      status: "confirmed",
      customerName: "Rahim Uddin",
      customerEmail: "rahim@shopszoo.test",
      customerPhone: "01712-345678",
      subtotal: 200,
      shippingFee: 60,
      total: 260,
    });
    expect(detail.items).toHaveLength(1);
    expect(detail.items[0]).toMatchObject({ name: "In Stock Gadget", qty: 2 });
    expect(detail.statusHistory.length).toBeGreaterThanOrEqual(1);
  });

  it("404s for an unknown id", async () => {
    const error = await rejection(getOrderAdmin(new Types.ObjectId().toString()));
    expect(error.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Transitions                                                         */
/* ------------------------------------------------------------------ */

describe("updateOrderStatus", () => {
  it("walks pending → confirmed → processing → shipped → delivered", async () => {
    const order = await makeOrder("pending");

    await setStatus(order.id, "confirmed");
    await setStatus(order.id, "processing");
    await setStatus(order.id, "shipped");
    const delivered = await setStatus(order.id, "delivered");

    expect(delivered.status).toBe("delivered");
    expect(delivered.statusHistory.map((entry) => entry.status)).toEqual([
      "pending",
      "confirmed",
      "processing",
      "shipped",
      "delivered",
    ]);
  });

  it("records who transitioned and why", async () => {
    const order = await makeOrder("pending");
    const updated = await setStatus(order.id, "confirmed", "Called the customer");

    const last = updated.statusHistory.at(-1)!;
    expect(last).toMatchObject({
      status: "confirmed",
      byName: "Super Admin",
      note: "Called the customer",
    });
  });

  it("rejects illegal jumps with the allowed targets in details", async () => {
    const order = await makeOrder("pending");

    const error = await rejection(setStatus(order.id, "shipped"));
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain('from "pending" to "shipped"');
    expect(error.details).toEqual({ allowed: ["confirmed", "cancelled"] });
  });

  it("rejects a no-op transition", async () => {
    const order = await makeOrder("processing");
    const error = await rejection(setStatus(order.id, "processing"));
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("already");
  });

  it("rejects moves out of terminal states", async () => {
    const delivered = await makeOrder("delivered");
    const cancelled = await makeOrder("cancelled");

    expect((await rejection(setStatus(delivered.id, "pending"))).statusCode).toBe(400);
    expect((await rejection(setStatus(cancelled.id, "confirmed"))).statusCode).toBe(400);
  });

  it("restocks and unwinds soldCount when an admin cancels", async () => {
    const order = await makeOrder("confirmed");

    const cancelled = await setStatus(order.id, "cancelled", "Customer changed their mind");
    expect(cancelled.status).toBe("cancelled");

    const product = await Product.findById(fx.productId).lean();
    expect(product?.stock).toBe(10); // 8 + 2
    expect(product?.soldCount).toBe(0); // 2 - 2
  });

  it("404s for an unknown order", async () => {
    const error = await rejection(setStatus(new Types.ObjectId().toString(), "confirmed"));
    expect(error.statusCode).toBe(404);
  });

  it("writes an audit entry for every transition", async () => {
    const order = await makeOrder("pending");
    await setStatus(order.id, "confirmed", "Verified payment");

    const log = await ActivityLog.findOne({
      module: "orders",
      action: "status_changed",
      targetId: order.id,
    });
    expect(log).not.toBeNull();
    expect(log?.description).toContain(order.orderNumber);
    expect(log?.description).toContain("pending → confirmed");
    expect(log?.metadata?.["from"]).toBe("pending");
    expect(log?.metadata?.["to"]).toBe("confirmed");
    expect(String(log?.actor)).toBe(fx.superAdminId);
  });

  it("applies the transition atomically (lost race → 409)", async () => {
    const order = await makeOrder("pending");

    // The status changes between our read and our conditional write —
    // exactly what happens when two moderators click at once.
    const stale = setOrderStatusSchema.parse({ status: "confirmed" });
    await Order.updateOne({ _id: order.id }, { $set: { status: "processing" } });

    const actor = {
      id: fx.superAdminId,
      name: "Super Admin",
      email: "admin@shopszoo.com",
      role: "super_admin" as const,
      permissions: [],
      isBlocked: false,
    };
    // Force the stale read the race requires.
    const spy = vi.spyOn(Order, "findById").mockReturnValueOnce({
      lean: () =>
        Promise.resolve({
          _id: new Types.ObjectId(order.id),
          status: "pending",
          orderNumber: order.orderNumber,
        }),
    } as never);

    const error = await rejection(updateOrderStatus(order.id, stale, actor));
    spy.mockRestore();

    expect(error.statusCode).toBe(409);

    // The winner's status stands; no history entry was appended.
    const fresh = await Order.findById(order.id).lean();
    expect(fresh?.status).toBe("processing");
    expect(fresh?.statusHistory).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the routes run)                 */
/* ------------------------------------------------------------------ */

describe("orders RBAC guards", () => {
  it("lets a super admin through every orders permission", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(
      requirePermission("orders", "view"),
    ).resolves.toMatchObject({ id: fx.superAdminId });
    await expect(requirePermission("orders", "update_status")).resolves.toBeTruthy();
    await expect(requirePermission("orders", "cancel")).resolves.toBeTruthy();
  });

  it("lets an assigned moderator read and transition, but not cancel", async () => {
    signIn(fx.updaterId, "moderator", "Order Updater");

    await expect(requirePermission("orders", "view")).resolves.toMatchObject({
      id: fx.updaterId,
    });
    await expect(requirePermission("orders", "update_status")).resolves.toBeTruthy();

    const denied = await rejection(requirePermission("orders", "cancel"));
    expect(denied).toBeInstanceOf(ForbiddenError);
    expect(denied.statusCode).toBe(403);
    expect(denied.message).toContain("orders:cancel");
  });

  it("lets a cancel-only moderator cancel but not progress or read", async () => {
    signIn(fx.cancellerId, "moderator", "Order Canceller");

    await expect(requirePermission("orders", "cancel")).resolves.toBeTruthy();

    expect((await rejection(requirePermission("orders", "update_status"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("orders", "view"))).statusCode).toBe(403);
  });

  it("denies a moderator with no orders permissions", async () => {
    signIn(fx.strangerId, "moderator", "Outsider Moderator");

    for (const action of ["view", "update_status", "cancel"] as const) {
      const error = await rejection(requirePermission("orders", action));
      expect(error.statusCode).toBe(403);
      expect(error.message).toContain(`orders:${action}`);
    }
  });

  it("denies customers outright", async () => {
    signIn(fx.customerId, "customer", "Rahim Uddin");

    const error = await rejection(requirePermission("orders", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("orders", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

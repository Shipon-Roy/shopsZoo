import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import {
  listCustomersQuerySchema,
  setCustomerBlockSchema,
  updateCustomerSchema,
} from "@/lib/validations/customer.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { WishlistItem } from "@/models/WishlistItem";
import {
  getCustomerDetail,
  listCustomers,
  setCustomerBlocked,
  updateCustomer,
} from "@/services/customers.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover. The
// stats tests perform several parallel reads, so they get a wider
// window.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 8 integration tests: customer account management.
 *
 * Covers list role-scoping (staff never leak into the customer list),
 * search/status/pagination filters, the detail stats (order count,
 * spend excluding cancelled, wishlist), profile updates, block/unblock
 * with its no-op guard, and the RBAC split (`customers:view` /
 * `customers:update` / `customers:block`). Permission probes run
 * through the real `requirePermission()` guard with a mocked session,
 * so the RBAC rules asserted here are the same ones the routes
 * execute.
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
  productId: string;
  secondProductId: string;
  cust1Id: string;
  cust2Id: string;
  superAdminId: string;
  /** Moderator with `customers:view` only. */
  viewId: string;
  /** Moderator with `customers:update` only. */
  updateId: string;
  /** Moderator with `customers:block` only. */
  blockId: string;
  /** Moderator with no customer permissions at all. */
  outsiderId: string;
}

let fx: Fixtures;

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

const superAdminActor = () => ({
  id: fx.superAdminId,
  name: "Super Admin",
  email: "admin@shopszoo.test",
  role: "super_admin" as const,
  permissions: [],
  isBlocked: false,
});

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
    Order.deleteMany({}),
    WishlistItem.deleteMany({}),
    ActivityLog.deleteMany({}),
    Product.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
  ]);

  await Promise.all([Order.init(), Product.init(), User.init()]);

  const category = await Category.create({
    name: "Customers",
    slug: "customers-suite",
    sortOrder: 1,
  });

  const [product, secondProduct] = await Promise.all([
    Product.create({
      name: "Customer Suite Product",
      slug: "customer-suite-product",
      description: "Fixture for the customer suite",
      category: category._id,
      price: 100,
      stock: 10,
      status: "published",
    }),
    Product.create({
      name: "Customer Suite Product Two",
      slug: "customer-suite-product-two",
      description: "Second fixture for the customer suite",
      category: category._id,
      price: 50,
      stock: 10,
      status: "published",
    }),
  ]);

  const [customerRole, adminRole, modRole] = await Promise.all([
    Role.create({ key: "customer", name: "Customer" }),
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
  ]);

  const [cust1, cust2, superAdmin, viewMod, updateMod, blockMod, outsider] =
    await Promise.all([
      User.create({
        name: "Cust One",
        email: "cust.one@shopszoo.test",
        password: "x".repeat(60),
        phone: "01712-345678",
        role: customerRole._id,
      }),
      User.create({
        name: "Cust Two",
        email: "cust.two@shopszoo.test",
        password: "x".repeat(60),
        phone: "01899-111222",
        role: customerRole._id,
      }),
      User.create({
        name: "Super Admin",
        email: "admin@shopszoo.test",
        password: "x".repeat(60),
        role: adminRole._id,
      }),
      User.create({
        name: "View Moderator",
        email: "view@shopszoo.test",
        password: "x".repeat(60),
        role: modRole._id,
        permissions: ["customers:view"],
      }),
      User.create({
        name: "Update Moderator",
        email: "update@shopszoo.test",
        password: "x".repeat(60),
        role: modRole._id,
        permissions: ["customers:update"],
      }),
      User.create({
        name: "Block Moderator",
        email: "block@shopszoo.test",
        password: "x".repeat(60),
        role: modRole._id,
        permissions: ["customers:block"],
      }),
      User.create({
        name: "Outsider Moderator",
        email: "outsider@shopszoo.test",
        password: "x".repeat(60),
        role: modRole._id,
        permissions: ["products:view"],
      }),
    ]);

  // Three orders for cust1: two countable (160 + 300), one cancelled
  // (250 — excluded from spend but still an order).
  const day = 86_400_000;
  await Order.create([
    {
      orderNumber: "SZ-S800001",
      user: cust1._id,
      items: [
        { product: product._id, name: "Customer Suite Product", slug: "customer-suite-product", price: 100, qty: 1 },
      ],
      subtotal: 100,
      shippingFee: 60,
      total: 160,
      paymentMethod: "cod",
      status: "processing",
      shippingAddress: {
        fullName: "Cust One",
        phone: "01712-345678",
        addressLine1: "12 Green Road",
        city: "Dhaka",
        district: "Dhaka",
        country: "Bangladesh",
      },
      statusHistory: [{ status: "processing", at: new Date(Date.now() - 2 * day) }],
      placedAt: new Date(Date.now() - 3 * day),
    },
    {
      orderNumber: "SZ-S800002",
      user: cust1._id,
      items: [
        { product: product._id, name: "Customer Suite Product", slug: "customer-suite-product", price: 100, qty: 2 },
      ],
      subtotal: 200,
      shippingFee: 100,
      total: 300,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: {
        fullName: "Cust One",
        phone: "01712-345678",
        addressLine1: "12 Green Road",
        city: "Dhaka",
        district: "Dhaka",
        country: "Bangladesh",
      },
      statusHistory: [{ status: "delivered", at: new Date(Date.now() - day) }],
      placedAt: new Date(Date.now() - day),
    },
    {
      orderNumber: "SZ-S800003",
      user: cust1._id,
      items: [
        { product: secondProduct._id, name: "Customer Suite Product Two", slug: "customer-suite-product-two", price: 250, qty: 1 },
      ],
      subtotal: 250,
      shippingFee: 0,
      total: 250,
      paymentMethod: "cod",
      status: "cancelled",
      shippingAddress: {
        fullName: "Cust One",
        phone: "01712-345678",
        addressLine1: "12 Green Road",
        city: "Dhaka",
        district: "Dhaka",
        country: "Bangladesh",
      },
      statusHistory: [{ status: "cancelled", at: new Date(Date.now() - 2 * day) }],
      placedAt: new Date(Date.now() - 2 * day),
    },
  ]);

  await WishlistItem.create([
    { user: cust1._id, product: product._id },
    { user: cust1._id, product: secondProduct._id },
  ]);

  fx = {
    productId: product._id.toString(),
    secondProductId: secondProduct._id.toString(),
    cust1Id: cust1._id.toString(),
    cust2Id: cust2._id.toString(),
    superAdminId: superAdmin._id.toString(),
    viewId: viewMod._id.toString(),
    updateId: updateMod._id.toString(),
    blockId: blockMod._id.toString(),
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
  // The suite mutates block state and profiles; restore the fixtures so
  // each test starts from the same baseline (orders and wishlist are
  // read-only here and stay put).
  await Promise.all([
    ActivityLog.deleteMany({}),
    User.updateOne(
      { _id: fx.cust1Id },
      { name: "Cust One", phone: "01712-345678", isBlocked: false },
    ),
    User.updateOne({ _id: fx.cust2Id }, { isBlocked: false }),
  ]);
});

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

describe("listCustomers", () => {
  it("lists customer accounts only — staff never appear", async () => {
    const { items, meta } = await listCustomers(
      listCustomersQuerySchema.parse({}),
    );

    expect(meta.total).toBe(2);
    const emails = items.map((item) => item.email);
    expect(emails).toContain("cust.one@shopszoo.test");
    expect(emails).toContain("cust.two@shopszoo.test");
    for (const staff of [
      "admin@shopszoo.test",
      "view@shopszoo.test",
      "update@shopszoo.test",
      "block@shopszoo.test",
      "outsider@shopszoo.test",
    ]) {
      expect(emails).not.toContain(staff);
    }
  });

  it("searches by name, email and phone", async () => {
    const byName = await listCustomers(
      listCustomersQuerySchema.parse({ q: "Cust Two" }),
    );
    expect(byName.items.map((item) => item.email)).toEqual([
      "cust.two@shopszoo.test",
    ]);

    const byEmail = await listCustomers(
      listCustomersQuerySchema.parse({ q: "cust.one@" }),
    );
    expect(byEmail.items.map((item) => item.email)).toEqual([
      "cust.one@shopszoo.test",
    ]);

    const byPhone = await listCustomers(
      listCustomersQuerySchema.parse({ q: "01899" }),
    );
    expect(byPhone.items.map((item) => item.email)).toEqual([
      "cust.two@shopszoo.test",
    ]);

    const noMatch = await listCustomers(
      listCustomersQuerySchema.parse({ q: "nobody-here" }),
    );
    expect(noMatch.items).toHaveLength(0);
  });

  it("filters by blocked status", async () => {
    await setCustomerBlocked(
      fx.cust2Id,
      setCustomerBlockSchema.parse({ isBlocked: true, reason: "spam" }),
      superAdminActor(),
    );

    const blocked = await listCustomers(
      listCustomersQuerySchema.parse({ status: "blocked" }),
    );
    expect(blocked.items.map((item) => item.email)).toEqual([
      "cust.two@shopszoo.test",
    ]);

    const active = await listCustomers(
      listCustomersQuerySchema.parse({ status: "active" }),
    );
    expect(active.items.map((item) => item.email)).toEqual([
      "cust.one@shopszoo.test",
    ]);

    const all = await listCustomers(listCustomersQuerySchema.parse({ status: "all" }));
    expect(all.meta.total).toBe(2);
  });

  it("treats regex metacharacters in q as literals", async () => {
    const weird = await listCustomers(
      listCustomersQuerySchema.parse({ q: "cust.(" }),
    );
    expect(weird.items).toHaveLength(0);
  });

  it("paginates with honest meta", async () => {
    const page1 = await listCustomers(
      listCustomersQuerySchema.parse({ page: 1, limit: 1 }),
    );
    const page2 = await listCustomers(
      listCustomersQuerySchema.parse({ page: 2, limit: 1 }),
    );

    expect(page1.items).toHaveLength(1);
    expect(page2.items).toHaveLength(1);
    expect(page1.meta.hasNextPage).toBe(true);
    expect(page2.meta.hasPrevPage).toBe(true);
    expect(page1.meta.total).toBe(2);
  });
});

/* ------------------------------------------------------------------ */
/* Detail                                                              */
/* ------------------------------------------------------------------ */

describe("getCustomerDetail", () => {
  it("returns the profile with stats and recent orders", async () => {
    const detail = await getCustomerDetail(fx.cust1Id);

    expect(detail).toMatchObject({
      id: fx.cust1Id,
      name: "Cust One",
      email: "cust.one@shopszoo.test",
      phone: "01712-345678",
      isBlocked: false,
    });
    // 3 orders placed, spend excludes the cancelled one (160 + 300).
    expect(detail.stats.orderCount).toBe(3);
    expect(detail.stats.totalSpend).toBe(460);
    expect(detail.stats.wishlistCount).toBe(2);
    expect(detail.stats.lastOrderAt).toBeInstanceOf(Date);

    expect(detail.recentOrders).toHaveLength(3);
    expect(detail.recentOrders.map((order) => order.orderNumber)).toEqual([
      "SZ-S800002",
      "SZ-S800003",
      "SZ-S800001",
    ]);
    expect(detail.recentOrders[0].total).toBe(300);
  });

  it("answers 404 for an unknown id", async () => {
    const error = await rejection(getCustomerDetail("000000000000000000000097"));
    expect(error.statusCode).toBe(404);
  });

  it("answers 404 for a staff account (only customers are described)", async () => {
    const error = await rejection(getCustomerDetail(fx.viewId));
    expect(error.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Profile update                                                      */
/* ------------------------------------------------------------------ */

describe("updateCustomer", () => {
  it("updates name and phone with an audit entry", async () => {
    const summary = await updateCustomer(
      fx.cust1Id,
      updateCustomerSchema.parse({ name: "Cust Renamed", phone: "01911-000111" }),
      superAdminActor(),
    );

    expect(summary).toMatchObject({
      name: "Cust Renamed",
      phone: "01911-000111",
      email: "cust.one@shopszoo.test",
    });

    const stored = await User.findById(fx.cust1Id).lean();
    expect(stored?.name).toBe("Cust Renamed");

    const log = await ActivityLog.findOne({ targetId: fx.cust1Id }).lean();
    expect(log).not.toBeNull();
    expect(String(log?.actor)).toBe(fx.superAdminId);
    expect(log?.action).toBe("updated");
    expect(log?.module).toBe("customers");
    expect(log?.targetModel).toBe("User");
    expect(log?.description).toContain("cust.one@shopszoo.test");
    expect(log?.metadata?.["fields"]).toEqual(
      expect.arrayContaining(["name", "phone"]),
    );
  });

  it("clears the phone when an empty string is sent", async () => {
    await updateCustomer(
      fx.cust1Id,
      updateCustomerSchema.parse({ phone: "" }),
      superAdminActor(),
    );

    const stored = await User.findById(fx.cust1Id).lean();
    expect(stored?.phone).toBeUndefined();
  });

  it("answers 404 for an unknown id", async () => {
    const error = await rejection(
      updateCustomer(
        "000000000000000000000096",
        updateCustomerSchema.parse({ name: "Ghost" }),
        superAdminActor(),
      ),
    );
    expect(error.statusCode).toBe(404);
    expect(await ActivityLog.countDocuments({})).toBe(0);
  });

  it("refuses an empty update at the schema level", () => {
    expect(() => updateCustomerSchema.parse({})).toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* Block / unblock                                                     */
/* ------------------------------------------------------------------ */

describe("setCustomerBlocked", () => {
  it("blocks and unblocks with audit entries", async () => {
    const blocked = await setCustomerBlocked(
      fx.cust2Id,
      setCustomerBlockSchema.parse({ isBlocked: true, reason: "abuse" }),
      superAdminActor(),
    );
    expect(blocked.isBlocked).toBe(true);

    let log = await ActivityLog.findOne({ targetId: fx.cust2Id }).lean();
    expect(log?.action).toBe("blocked");
    expect(log?.module).toBe("customers");
    expect(log?.metadata?.["reason"]).toBe("abuse");

    const unblocked = await setCustomerBlocked(
      fx.cust2Id,
      setCustomerBlockSchema.parse({ isBlocked: false }),
      superAdminActor(),
    );
    expect(unblocked.isBlocked).toBe(false);

    log = await ActivityLog.findOne({
      targetId: fx.cust2Id,
      action: "unblocked",
    }).lean();
    expect(log).not.toBeNull();
  });

  it("answers 400 on a no-op", async () => {
    const already = await rejection(
      setCustomerBlocked(
        fx.cust2Id,
        setCustomerBlockSchema.parse({ isBlocked: false }),
        superAdminActor(),
      ),
    );
    expect(already.statusCode).toBe(400);
    expect(already.message).toContain("already active");

    await setCustomerBlocked(
      fx.cust2Id,
      setCustomerBlockSchema.parse({ isBlocked: true }),
      superAdminActor(),
    );
    const again = await rejection(
      setCustomerBlocked(
        fx.cust2Id,
        setCustomerBlockSchema.parse({ isBlocked: true }),
        superAdminActor(),
      ),
    );
    expect(again.statusCode).toBe(400);
    expect(again.message).toContain("already blocked");
    expect(await ActivityLog.countDocuments({})).toBe(1);
  });

  it("answers 404 for unknown and staff targets", async () => {
    expect(
      (
        await rejection(
          setCustomerBlocked(
            "000000000000000000000095",
            setCustomerBlockSchema.parse({ isBlocked: true }),
            superAdminActor(),
          ),
        )
      ).statusCode,
    ).toBe(404);

    // A moderator is not a customer — the endpoint cannot freeze staff.
    expect(
      (
        await rejection(
          setCustomerBlocked(
            fx.viewId,
            setCustomerBlockSchema.parse({ isBlocked: true }),
            superAdminActor(),
          ),
        )
      ).statusCode,
    ).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the routes run)                 */
/* ------------------------------------------------------------------ */

describe("customer RBAC guards", () => {
  it("lets a super admin through every customer permission", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("customers", "view")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
    await expect(requirePermission("customers", "update")).resolves.toBeTruthy();
    await expect(requirePermission("customers", "block")).resolves.toBeTruthy();
  });

  it("lets a view-only moderator read, but not edit or block", async () => {
    signIn(fx.viewId, "moderator", "View Moderator");

    await expect(requirePermission("customers", "view")).resolves.toMatchObject({
      id: fx.viewId,
    });
    expect((await rejection(requirePermission("customers", "update"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("customers", "block"))).statusCode).toBe(403);
  });

  it("lets an edit-only moderator update, but not read or block", async () => {
    signIn(fx.updateId, "moderator", "Update Moderator");

    await expect(requirePermission("customers", "update")).resolves.toMatchObject({
      id: fx.updateId,
    });
    expect((await rejection(requirePermission("customers", "view"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("customers", "block"))).statusCode).toBe(403);
  });

  it("lets a block-only moderator block, but not read or edit", async () => {
    signIn(fx.blockId, "moderator", "Block Moderator");

    await expect(requirePermission("customers", "block")).resolves.toMatchObject({
      id: fx.blockId,
    });
    expect((await rejection(requirePermission("customers", "view"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("customers", "update"))).statusCode).toBe(403);
  });

  it("denies a moderator with no customer permissions", async () => {
    signIn(fx.outsiderId, "moderator", "Outsider Moderator");

    for (const action of ["view", "update", "block"] as const) {
      const error = await rejection(requirePermission("customers", action));
      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error.statusCode).toBe(403);
      expect(error.message).toContain(`customers:${action}`);
    }
  });

  it("denies customers outright", async () => {
    signIn(fx.cust1Id, "customer", "Cust One");

    const error = await rejection(requirePermission("customers", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("customers", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

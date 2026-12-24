import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { USER_ROLES } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { CodSettlement } from "@/models/CodSettlement";
import { Coupon } from "@/models/Coupon";
import { Notification } from "@/models/Notification";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Review } from "@/models/Review";
import { Role } from "@/models/Role";
import { Shipment } from "@/models/Shipment";
import { User } from "@/models/User";
import { getDashboardOverview } from "@/services/overview.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Overview integration tests.
 *
 * The fixtures put known values in every collection the overview reads, so
 * the test asserts both halves of the contract:
 * - each permitted widget reports live aggregates (order statuses, 30-day
 *   revenue excluding cancellations, per-product low-stock thresholds,
 *   settlement sums, active coupons, unread inbox);
 * - unpermitted widgets are omitted without ever leaking another module's
 *   data or another user's notifications.
 */

const DAY = 86_400_000;

let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  superAdmin: AuthContext;
  limitedMod: AuthContext;
  opsMod: AuthContext;
  notifMod: AuthContext;
  emptyMod: AuthContext;
}

let fx: Fixtures;

function actor(
  id: string,
  name: string,
  role: AuthContext["role"],
  permissions: string[],
): AuthContext {
  return {
    id,
    name,
    email: `${name.toLowerCase().replace(/\s+/g, "-")}@shopszoo.test`,
    role,
    permissions,
    isBlocked: false,
  };
}

async function seed(): Promise<void> {
  await Promise.all([
    ActivityLog.deleteMany({}),
    Category.deleteMany({}),
    CodSettlement.deleteMany({}),
    Coupon.deleteMany({}),
    Notification.deleteMany({}),
    Order.deleteMany({}),
    Product.deleteMany({}),
    Review.deleteMany({}),
    Role.deleteMany({}),
    Shipment.deleteMany({}),
    User.deleteMany({}),
  ]);

  const [superRole, moderatorRole, customerRole] = await Role.create([
    { key: USER_ROLES.SUPER_ADMIN, name: "Super Admin" },
    { key: USER_ROLES.MODERATOR, name: "Moderator" },
    { key: USER_ROLES.CUSTOMER, name: "Customer" },
  ]);

  const users = await User.create([
    {
      name: "Overview Super Admin",
      email: "overview-super@shopszoo.test",
      password: "hashed-password",
      role: superRole._id,
      permissions: [],
    },
    {
      name: "Limited Moderator",
      email: "overview-limited@shopszoo.test",
      password: "hashed-password",
      role: moderatorRole._id,
      permissions: ["products:view", "reviews:view"],
    },
    {
      name: "Ops Moderator",
      email: "overview-ops@shopszoo.test",
      password: "hashed-password",
      role: moderatorRole._id,
      permissions: ["orders:view", "courier:view"],
    },
    {
      name: "Notif Moderator",
      email: "overview-notif@shopszoo.test",
      password: "hashed-password",
      role: moderatorRole._id,
      permissions: ["notifications:view"],
    },
    {
      name: "Empty Moderator",
      email: "overview-empty@shopszoo.test",
      password: "hashed-password",
      role: moderatorRole._id,
      permissions: [],
    },
    {
      name: "Customer One",
      email: "overview-customer1@shopszoo.test",
      password: "hashed-password",
      role: customerRole._id,
    },
    {
      name: "Customer Two",
      email: "overview-customer2@shopszoo.test",
      password: "hashed-password",
      role: customerRole._id,
      permissions: [],
      isBlocked: true,
    },
    {
      name: "Customer Three",
      email: "overview-customer3@shopszoo.test",
      password: "hashed-password",
      role: customerRole._id,
    },
  ]);
  const [superAdmin, limitedMod, opsMod, notifMod, emptyMod, customer1, customer2, customer3] =
    users;

  // Customer Two registered outside the 30-day window; the other two are new.
  // Use the raw collection: Mongoose timestamps would overwrite `createdAt`
  // on a normal model update.
  await User.collection.updateOne(
    { _id: customer2._id },
    { $set: { createdAt: new Date(Date.now() - 45 * DAY) } },
  );

  fx = {
    superAdmin: actor(superAdmin._id.toString(), superAdmin.name, "super_admin", []),
    limitedMod: actor(limitedMod._id.toString(), limitedMod.name, "moderator", [
      "products:view",
      "reviews:view",
    ]),
    opsMod: actor(opsMod._id.toString(), opsMod.name, "moderator", [
      "orders:view",
      "courier:view",
    ]),
    notifMod: actor(notifMod._id.toString(), notifMod.name, "moderator", [
      "notifications:view",
    ]),
    emptyMod: actor(emptyMod._id.toString(), emptyMod.name, "moderator", []),
  };

  const category = await Category.create({ name: "Overview", slug: "overview" });

  const products = await Product.create([
    {
      name: "Low Stock Widget",
      slug: "low-stock-widget",
      description: "Low stock fixture",
      category: category._id,
      price: 50,
      stock: 2,
      status: "published",
      lowStockThreshold: 3,
    },
    {
      name: "Out Of Stock Gadget",
      slug: "out-of-stock-gadget",
      description: "Out of stock fixture",
      category: category._id,
      price: 100,
      stock: 0,
      status: "published",
      lowStockThreshold: 5,
    },
    {
      name: "Healthy Product",
      slug: "healthy-product",
      description: "Healthy fixture",
      category: category._id,
      price: 60,
      stock: 10,
      status: "published",
      lowStockThreshold: 5,
    },
    {
      name: "Default Threshold Low",
      slug: "default-threshold-low",
      description: "Uses the default low-stock threshold",
      category: category._id,
      price: 80,
      stock: 5,
      status: "published",
    },
    {
      name: "Pending Approval Draft",
      slug: "pending-approval-draft",
      description: "Moderator submission awaiting approval",
      category: category._id,
      price: 90,
      stock: 0,
      status: "draft",
      approval: { status: "pending", at: new Date() },
    },
    {
      name: "Archived Product",
      slug: "archived-product",
      description: "Archived product fixture",
      category: category._id,
      price: 70,
      stock: 0,
      status: "archived",
    },
  ]);
  const [p1, p2, p3] = products;

  const address = {
    fullName: "Overview Fixture",
    phone: "01712345678",
    addressLine1: "12 Green Road",
    city: "Dhaka",
    country: "Bangladesh",
  };

  const orderDocs = await Order.create([
    {
      orderNumber: "SZ-OV0001",
      user: customer1._id,
      items: [
        { product: p1._id, name: p1.name, slug: p1.slug, price: 50, qty: 2 },
      ],
      subtotal: 100,
      shippingFee: 0,
      total: 100,
      paymentMethod: "cod",
      status: "pending",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 2 * DAY),
    },
    {
      orderNumber: "SZ-OV0002",
      user: customer1._id,
      items: [
        { product: p1._id, name: p1.name, slug: p1.slug, price: 50, qty: 2 },
      ],
      subtotal: 100,
      shippingFee: 0,
      total: 100,
      paymentMethod: "cod",
      status: "pending",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 1 * DAY),
    },
    {
      orderNumber: "SZ-OV0003",
      user: customer2._id,
      items: [
        { product: p2._id, name: p2.name, slug: p2.slug, price: 200, qty: 1 },
      ],
      subtotal: 200,
      shippingFee: 0,
      total: 200,
      paymentMethod: "cod",
      status: "confirmed",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 3 * DAY),
    },
    {
      orderNumber: "SZ-OV0004",
      user: customer3._id,
      items: [
        { product: p1._id, name: p1.name, slug: p1.slug, price: 50, qty: 3 },
      ],
      subtotal: 150,
      shippingFee: 0,
      total: 150,
      paymentMethod: "cod",
      status: "processing",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 4 * DAY),
    },
    {
      orderNumber: "SZ-OV0005",
      user: customer1._id,
      items: [
        { product: p3._id, name: p3.name, slug: p3.slug, price: 60, qty: 1 },
      ],
      subtotal: 60,
      shippingFee: 0,
      total: 60,
      paymentMethod: "cod",
      status: "shipped",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 5 * DAY),
    },
    {
      orderNumber: "SZ-OV0006",
      user: customer2._id,
      items: [
        { product: p2._id, name: p2.name, slug: p2.slug, price: 300, qty: 1 },
      ],
      subtotal: 300,
      shippingFee: 0,
      total: 300,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 6 * DAY),
    },
    {
      orderNumber: "SZ-OV0007",
      user: customer3._id,
      items: [
        { product: p2._id, name: p2.name, slug: p2.slug, price: 100, qty: 5 },
      ],
      subtotal: 500,
      shippingFee: 0,
      total: 500,
      paymentMethod: "cod",
      status: "cancelled",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 7 * DAY),
    },
    {
      orderNumber: "SZ-OV0008",
      user: customer1._id,
      items: [
        { product: p3._id, name: p3.name, slug: p3.slug, price: 111, qty: 9 },
      ],
      subtotal: 999,
      shippingFee: 0,
      total: 999,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 45 * DAY),
    },
  ]);
  const [o1, o2, o3, o4, o5, o6, o7] = orderDocs;

  await Review.create([
    {
      user: customer1._id,
      product: p1._id,
      order: o6._id,
      rating: 5,
      body: "Great product and quick delivery.",
      status: "pending",
    },
    {
      user: customer2._id,
      product: p2._id,
      order: o6._id,
      rating: 4,
      body: "Works as expected, good value.",
      status: "pending",
    },
    {
      user: customer3._id,
      product: p3._id,
      order: o6._id,
      rating: 5,
      body: "Approved fixture review body.",
      status: "approved",
    },
  ]);

  await Shipment.create([
    {
      order: o1._id,
      courier: "manual",
      trackingNumber: "SZ-OV-SHIP-1",
      status: "booked",
    },
    {
      order: o2._id,
      courier: "manual",
      trackingNumber: "SZ-OV-SHIP-2",
      status: "in_transit",
    },
    {
      order: o3._id,
      courier: "manual",
      trackingNumber: "SZ-OV-SHIP-3",
      status: "out_for_delivery",
    },
    {
      order: o4._id,
      courier: "manual",
      trackingNumber: "SZ-OV-SHIP-4",
      status: "delivered",
    },
    {
      order: o5._id,
      courier: "manual",
      trackingNumber: "SZ-OV-SHIP-5",
      status: "failed",
    },
  ]);

  await CodSettlement.create([
    {
      order: o1._id,
      orderNumber: o1.orderNumber,
      amount: 120,
      status: "open",
    },
    {
      order: o2._id,
      orderNumber: o2.orderNumber,
      amount: 231.5,
      status: "collected",
    },
    {
      order: o3._id,
      orderNumber: o3.orderNumber,
      amount: 300.25,
      status: "collected",
    },
    {
      order: o4._id,
      orderNumber: o4.orderNumber,
      amount: 400,
      status: "remitted",
    },
    {
      order: o5._id,
      orderNumber: o5.orderNumber,
      amount: 50,
      status: "void",
    },
  ]);

  await Coupon.create([
    {
      code: "ACTIVE10",
      discountType: "percentage",
      discountValue: 10,
      isActive: true,
    },
    {
      code: "FUTURE10",
      discountType: "percentage",
      discountValue: 10,
      isActive: true,
      startsAt: new Date(Date.now() + 7 * DAY),
      expiresAt: new Date(Date.now() + 14 * DAY),
    },
    {
      code: "INACTIVE10",
      discountType: "fixed",
      discountValue: 10,
      isActive: false,
    },
    {
      code: "EXPIRED10",
      discountType: "fixed",
      discountValue: 10,
      isActive: true,
      expiresAt: new Date(Date.now() - DAY),
    },
    {
      code: "EXHAUSTED10",
      discountType: "fixed",
      discountValue: 10,
      isActive: true,
      usageLimit: 2,
      usedCount: 2,
    },
  ]);

  await Notification.create([
    {
      recipient: superAdmin._id,
      type: "order_placed",
      title: "Super admin unread one",
      read: false,
    },
    {
      recipient: superAdmin._id,
      type: "order_placed",
      title: "Super admin unread two",
      read: false,
    },
    {
      recipient: superAdmin._id,
      type: "low_stock",
      title: "Super admin read row",
      read: true,
    },
    {
      recipient: notifMod._id,
      type: "review_pending",
      title: "Notif moderator unread row",
      read: false,
    },
    {
      recipient: notifMod._id,
      type: "review_approved",
      title: "Notif moderator read row",
      read: true,
    },
  ]);

  await ActivityLog.create(
    Array.from({ length: 7 }, (_, index) => ({
      actor: superAdmin._id,
      actorRole: "super_admin",
      action: index % 2 === 0 ? "created" : "updated",
      module: index % 2 === 0 ? "products" : "orders",
      description: `Overview activity ${index + 1}`,
    })),
  );

  // Keep the destructured ids referenced so lint (no-unused-vars) stays happy.
  void [o7, category];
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

  await seed();
});

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)[
    "__shopszoo_mongodb_connection__"
  ];
});

describe("dashboard overview", () => {
  it("returns every live section with hand-checked aggregates for a Super Admin", async () => {
    const overview = await getDashboardOverview(fx.superAdmin);

    expect(overview.analytics).not.toBeNull();
    expect(overview.analytics!.summary).toMatchObject({
      revenue: 910,
      orders: 6,
      cancelledOrders: 1,
      newCustomers: 2,
    });
    expect(overview.analytics!.summary.aov).toBeCloseTo(910 / 6, 5);
    expect(overview.analytics!.revenueByDay).toHaveLength(30);
    expect(
      overview.analytics!.revenueByDay.reduce((sum, day) => sum + day.revenue, 0),
    ).toBe(910);
    expect(
      overview.analytics!.topProducts.map((product) => ({
        name: product.name,
        qty: product.qty,
        revenue: product.revenue,
      })),
    ).toEqual([
      { name: "Out Of Stock Gadget", qty: 2, revenue: 500 },
      { name: "Low Stock Widget", qty: 7, revenue: 350 },
      { name: "Healthy Product", qty: 1, revenue: 60 },
    ]);

    expect(overview.orders).not.toBeNull();
    expect(overview.orders!.statusCounts).toEqual({
      all: 8,
      pending: 2,
      confirmed: 1,
      processing: 1,
      shipped: 1,
      delivered: 2,
      cancelled: 1,
      returned: 0,
    });
    expect(overview.orders!.recent).toHaveLength(6);
    expect(overview.orders!.recent.map((order) => order.orderNumber)).toEqual([
      "SZ-OV0002",
      "SZ-OV0001",
      "SZ-OV0003",
      "SZ-OV0004",
      "SZ-OV0005",
      "SZ-OV0006",
    ]);
    expect(overview.orders!.recent[1]).toMatchObject({
      customerName: "Overview Fixture",
      customerEmail: "overview-customer1@shopszoo.test",
      city: "Dhaka",
      total: 100,
    });

    expect(overview.products).toMatchObject({
      statusCounts: { total: 6, published: 4, draft: 1, archived: 1 },
      lowStock: 2,
      outOfStock: 1,
      pendingApproval: 1,
    });
    expect(
      overview.products!.watchlist.map((product) => ({
        name: product.name,
        stock: product.stock,
        lowStockThreshold: product.lowStockThreshold,
      })),
    ).toEqual([
      { name: "Out Of Stock Gadget", stock: 0, lowStockThreshold: 5 },
      { name: "Low Stock Widget", stock: 2, lowStockThreshold: 3 },
      { name: "Default Threshold Low", stock: 5, lowStockThreshold: 5 },
    ]);

    expect(overview.customers).toEqual({ total: 3, blocked: 1 });
    expect(overview.reviews).toEqual({ total: 3, pending: 2 });

    expect(overview.courier!.shipments).toEqual({
      total: 5,
      active: 3,
      booked: 1,
      inTransit: 1,
      outForDelivery: 1,
      delivered: 1,
      failed: 1,
    });
    expect(overview.courier!.settlements).toEqual({
      openCount: 1,
      openAmount: 120,
      collectedCount: 2,
      collectedAmount: 531.75,
      remittedCount: 1,
      remittedAmount: 400,
    });

    expect(overview.coupons).toEqual({ active: 1 });
    expect(overview.notifications!.unread).toBe(2);
    expect(overview.notifications!.recent).toHaveLength(3);
    expect(overview.activity).toHaveLength(5);
    expect(overview.activity![0].actor?.name).toBe("Overview Super Admin");
  });

  it("only loads sections permitted to a limited moderator", async () => {
    const overview = await getDashboardOverview(fx.limitedMod);

    expect(overview.products).not.toBeNull();
    expect(overview.reviews).toEqual({ total: 3, pending: 2 });

    expect(overview.analytics).toBeNull();
    expect(overview.orders).toBeNull();
    expect(overview.customers).toBeNull();
    expect(overview.courier).toBeNull();
    expect(overview.coupons).toBeNull();
    expect(overview.notifications).toBeNull();
    expect(overview.activity).toBeNull();
  });

  it("gives an ops moderator order and courier widgets without analytics", async () => {
    const overview = await getDashboardOverview(fx.opsMod);

    expect(overview.orders!.statusCounts.pending).toBe(2);
    expect(overview.orders!.statusCounts.all).toBe(8);
    expect(overview.orders!.recent).toHaveLength(6);
    expect(overview.courier!.shipments.failed).toBe(1);
    expect(overview.courier!.settlements.collectedAmount).toBe(531.75);

    expect(overview.analytics).toBeNull();
    expect(overview.products).toBeNull();
    expect(overview.customers).toBeNull();
    expect(overview.reviews).toBeNull();
    expect(overview.coupons).toBeNull();
    expect(overview.notifications).toBeNull();
    expect(overview.activity).toBeNull();
  });

  it("scopes notifications to the caller's own inbox", async () => {
    const overview = await getDashboardOverview(fx.notifMod);

    expect(overview.notifications).not.toBeNull();
    expect(overview.notifications!.unread).toBe(1);
    expect(overview.notifications!.recent.map((row) => row.title)).toEqual([
      "Notif moderator read row",
      "Notif moderator unread row",
    ]);
    expect(
      overview.notifications!.recent.some((row) =>
        row.title.startsWith("Super admin"),
      ),
    ).toBe(false);

    expect(overview.analytics).toBeNull();
    expect(overview.orders).toBeNull();
    expect(overview.products).toBeNull();
    expect(overview.customers).toBeNull();
    expect(overview.reviews).toBeNull();
    expect(overview.courier).toBeNull();
    expect(overview.coupons).toBeNull();
    expect(overview.activity).toBeNull();
  });

  it("returns an empty overview when a moderator has no permissions", async () => {
    const overview = await getDashboardOverview(fx.emptyMod);

    expect(overview).toEqual({
      analytics: null,
      orders: null,
      products: null,
      customers: null,
      reviews: null,
      courier: null,
      coupons: null,
      notifications: null,
      activity: null,
    });
  });
});

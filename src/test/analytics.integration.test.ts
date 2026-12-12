import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import {
  analyticsQuerySchema,
  parseAnalyticsQuery,
} from "@/lib/validations/analytics.schema";
import { Order } from "@/models/Order";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { getAnalyticsReport } from "@/services/analytics.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover — the
// report runs four aggregations per call.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 8 integration tests: the analytics report.
 *
 * The fixtures place five orders with known totals, statuses and
 * positions in time (two inside a 7-day window, one 40 days back) so
 * every aggregate has a hand-computed expected value: revenue that
 * excludes cancelled orders, zero-filled day buckets, a status
 * breakdown that does NOT hide cancellations, top products built from
 * item snapshots, and customer signups counted by role. The RBAC
 * probes run through the real `requirePermission()` guard.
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

const DAY = 86_400_000;
const ymd = (date: Date) => date.toISOString().slice(0, 10);

interface Fixtures {
  superAdminId: string;
  viewId: string;
  outsiderId: string;
  customerId: string;
  p1: string;
  p2: string;
  p3: string;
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

function signIn(userId: string, role: string, name = "Tester"): void {
  sessionState.user = {
    id: userId,
    email: `${role}@shopszoo.test`,
    name,
    role,
    isBlocked: false,
  };
}

/**
 * Re-creates the five fixture orders so each test starts from the
 * same state (the last test empties the collection on purpose).
 *
 * In-window (30 days): O1 delivered 260, O2 processing 160,
 * O3 cancelled 200, O4 pending 160 → revenue 580, orders 3.
 * Out-of-window: O5 delivered 999, 40 days back.
 */
async function seedOrders(): Promise<void> {
  await Order.deleteMany({});

  const address = {
    fullName: "Analytics Fixture",
    phone: "01712-345678",
    addressLine1: "12 Green Road",
    city: "Dhaka",
    district: "Dhaka",
    country: "Bangladesh",
  };

  await Order.create([
    {
      orderNumber: "SZ-A000001",
      user: fx.customerId,
      items: [
        { product: fx.p1, name: "Alpha Widget", slug: "alpha-widget", price: 100, qty: 2 },
        { product: fx.p2, name: "Beta Gadget", slug: "beta-gadget", price: 60, qty: 1 },
      ],
      subtotal: 260,
      shippingFee: 0,
      total: 260,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 2 * DAY),
    },
    {
      orderNumber: "SZ-A000002",
      user: fx.customerId,
      items: [
        { product: fx.p1, name: "Alpha Widget", slug: "alpha-widget", price: 100, qty: 1 },
      ],
      subtotal: 100,
      shippingFee: 60,
      total: 160,
      paymentMethod: "cod",
      status: "processing",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 1 * DAY),
    },
    {
      orderNumber: "SZ-A000003",
      user: fx.customerId,
      items: [
        { product: fx.p2, name: "Beta Gadget", slug: "beta-gadget", price: 50, qty: 4 },
      ],
      subtotal: 200,
      shippingFee: 0,
      total: 200,
      paymentMethod: "cod",
      status: "cancelled",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 1 * DAY),
    },
    {
      orderNumber: "SZ-A000004",
      user: fx.customerId,
      items: [
        { product: fx.p1, name: "Alpha Widget", slug: "alpha-widget", price: 100, qty: 1 },
      ],
      subtotal: 100,
      shippingFee: 60,
      total: 160,
      paymentMethod: "cod",
      status: "pending",
      shippingAddress: address,
      placedAt: new Date(),
    },
    {
      orderNumber: "SZ-A000005",
      user: fx.customerId,
      items: [
        { product: fx.p3, name: "Gamma Tool", slug: "gamma-tool", price: 999, qty: 1 },
      ],
      subtotal: 999,
      shippingFee: 0,
      total: 999,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: address,
      placedAt: new Date(Date.now() - 40 * DAY),
    },
  ]);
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

  await Promise.all([Order.deleteMany({}), Role.deleteMany({}), User.deleteMany({})]);
  await Promise.all([Order.init(), User.init()]);

  const [superAdminRole, modRole, customerRole] = await Promise.all([
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
    Role.create({ key: "customer", name: "Customer" }),
  ]);

  const [superAdmin, viewMod, outsider, custNow1] = await Promise.all([
    User.create({
      name: "Super Admin",
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: superAdminRole._id,
    }),
    User.create({
      name: "Analytics Viewer",
      email: "viewer@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["analytics:view"],
    }),
    User.create({
      name: "Products Moderator",
      email: "products@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:view"],
    }),
    User.create({
      name: "Fresh Customer One",
      email: "fresh1@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
  ]);

  // Signup-only accounts: their dates drive the customer series, and
  // two of them (10 / 40 days back) sit at the window boundaries.
  await Promise.all([
    User.create({
      name: "Fresh Customer Two",
      email: "fresh2@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
    User.create({
      name: "Ten Day Customer",
      email: "ten@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
      createdAt: new Date(Date.now() - 10 * DAY),
    }),
    User.create({
      name: "Forty Day Customer",
      email: "forty@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
      createdAt: new Date(Date.now() - 40 * DAY),
    }),
  ]);

  fx = {
    superAdminId: superAdmin._id.toString(),
    viewId: viewMod._id.toString(),
    outsiderId: outsider._id.toString(),
    customerId: custNow1._id.toString(),
    p1: new mongoose.Types.ObjectId().toString(),
    p2: new mongoose.Types.ObjectId().toString(),
    p3: new mongoose.Types.ObjectId().toString(),
  };

  await seedOrders();
}, 180_000);

afterAll(async () => {
  sessionState.user = null;
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  sessionState.user = null;
  await seedOrders();
});

/* ------------------------------------------------------------------ */
/* The report                                                          */
/* ------------------------------------------------------------------ */

describe("getAnalyticsReport", () => {
  it("computes the summary with cancelled orders excluded", async () => {
    const report = await getAnalyticsReport(analyticsQuerySchema.parse({}));

    // Revenue: 260 + 160 + 160 (the 200 cancellation earns nothing).
    expect(report.summary.revenue).toBe(580);
    expect(report.summary.orders).toBe(3);
    expect(report.summary.cancelledOrders).toBe(1);
    expect(report.summary.aov).toBeCloseTo(580 / 3, 5);
    // Two signups today + one 10 days ago; the 40-day-old account and
    // every staff account are out of the window / out of the role.
    expect(report.summary.newCustomers).toBe(3);
    expect(report.days).toBe(30);
    expect(report.since).toBeInstanceOf(Date);
    expect(report.generatedAt).toBeInstanceOf(Date);
  });

  it("zero-fills the revenue series across the whole window", async () => {
    const report = await getAnalyticsReport(analyticsQuerySchema.parse({ days: 30 }));

    expect(report.revenueByDay).toHaveLength(30);

    const byDate = new Map(report.revenueByDay.map((day) => [day.date, day]));
    expect(byDate.get(ymd(new Date(Date.now() - 2 * DAY)))).toMatchObject({
      revenue: 260,
      orders: 1,
    });
    // The cancelled order must not add revenue on its day.
    expect(byDate.get(ymd(new Date(Date.now() - 1 * DAY)))).toMatchObject({
      revenue: 160,
      orders: 1,
    });
    expect(byDate.get(ymd(new Date()))).toMatchObject({ revenue: 160, orders: 1 });

    const emptyDays = report.revenueByDay.filter((day) => day.revenue === 0);
    expect(emptyDays.length).toBe(27);
    for (const day of emptyDays) {
      expect(day.orders).toBe(0);
    }

    // Dates are consecutive UTC days, oldest first.
    const dates = report.revenueByDay.map((day) => day.date);
    expect(dates[0]).toBe(ymd(new Date(report.since.getTime())));
    const expected = dates.map((_, index) =>
      ymd(new Date(report.since.getTime() + index * DAY)),
    );
    expect(dates).toEqual(expected);
  });

  it("breaks orders down by status without hiding cancellations", async () => {
    const report = await getAnalyticsReport(analyticsQuerySchema.parse({ days: 30 }));

    const counts = new Map(report.ordersByStatus.map((row) => [row.status, row.count]));
    expect(counts.get("delivered")).toBe(1);
    expect(counts.get("processing")).toBe(1);
    expect(counts.get("pending")).toBe(1);
    expect(counts.get("cancelled")).toBe(1);
    expect(report.ordersByStatus).toHaveLength(4);
  });

  it("ranks top products from snapshots, excluding cancelled orders", async () => {
    const report = await getAnalyticsReport(analyticsQuerySchema.parse({ days: 30 }));

    expect(report.topProducts).toHaveLength(2);
    expect(report.topProducts[0]).toMatchObject({
      productId: fx.p1,
      name: "Alpha Widget",
      slug: "alpha-widget",
      qty: 4, // 2 + 1 + 1 across O1, O2, O4
      revenue: 400, // 200 + 100 + 100
    });
    expect(report.topProducts[1]).toMatchObject({
      productId: fx.p2,
      name: "Beta Gadget",
      qty: 1, // O1 only — the 4-piece cancelled O3 is excluded
      revenue: 60,
    });
    // The 40-day-old order's product never appears in a 30-day window.
    expect(report.topProducts.some((row) => row.productId === fx.p3)).toBe(false);
  });

  it("counts only customer-role signups per day", async () => {
    const report = await getAnalyticsReport(analyticsQuerySchema.parse({ days: 30 }));

    expect(report.customersByDay).toHaveLength(30);
    const byDate = new Map(report.customersByDay.map((day) => [day.date, day.count]));
    expect(byDate.get(ymd(new Date()))).toBe(2);
    expect(byDate.get(ymd(new Date(Date.now() - 10 * DAY)))).toBe(1);
    expect(byDate.get(ymd(new Date(Date.now() - 40 * DAY)))).toBeUndefined();

    const total = report.customersByDay.reduce((sum, day) => sum + day.count, 0);
    expect(total).toBe(3);
  });

  it("honours a 7-day window", async () => {
    const report = await getAnalyticsReport(analyticsQuerySchema.parse({ days: 7 }));

    expect(report.revenueByDay).toHaveLength(7);
    expect(report.customersByDay).toHaveLength(7);
    // The 10-day-old signup falls outside; today's two remain.
    expect(report.summary.newCustomers).toBe(2);
    // The in-window orders (2 days back and newer) are unchanged.
    expect(report.summary.revenue).toBe(580);
    expect(report.summary.orders).toBe(3);
    expect(report.summary.cancelledOrders).toBe(1);
  });

  it("includes older data in a 90-day window", async () => {
    const report = await getAnalyticsReport(analyticsQuerySchema.parse({ days: 90 }));

    expect(report.revenueByDay).toHaveLength(90);
    expect(report.summary.revenue).toBe(580 + 999);
    expect(report.summary.orders).toBe(4);
    expect(report.summary.newCustomers).toBe(4);

    const delivered = report.ordersByStatus.find((row) => row.status === "delivered");
    expect(delivered?.count).toBe(2);
    expect(report.topProducts.some((row) => row.productId === fx.p3)).toBe(true);
  });

  it("returns an honest all-zero report when the window has no orders", async () => {
    // Last test on purpose: it empties the collection.
    await Order.deleteMany({});

    const report = await getAnalyticsReport(analyticsQuerySchema.parse({ days: 7 }));

    expect(report.summary).toMatchObject({
      revenue: 0,
      orders: 0,
      cancelledOrders: 0,
      aov: 0,
    });
    expect(report.revenueByDay.every((day) => day.revenue === 0 && day.orders === 0)).toBe(
      true,
    );
    expect(report.ordersByStatus).toHaveLength(0);
    expect(report.topProducts).toHaveLength(0);
    // Signups are independent of orders.
    expect(report.summary.newCustomers).toBe(2);
  });
});

/* ------------------------------------------------------------------ */
/* Query schema (the route's strict parse + the page's lenient parse)  */
/* ------------------------------------------------------------------ */

describe("analytics query schema", () => {
  it("defaults to 30 days and accepts the offered ranges", () => {
    expect(analyticsQuerySchema.parse({}).days).toBe(30);
    expect(analyticsQuerySchema.parse({ days: "7" }).days).toBe(7);
    expect(analyticsQuerySchema.parse({ days: "90" }).days).toBe(90);
  });

  it("rejects unsupported ranges strictly", () => {
    expect(() => analyticsQuerySchema.parse({ days: "999" })).toThrow();
    expect(() => analyticsQuerySchema.parse({ days: "0" })).toThrow();
    expect(() => analyticsQuerySchema.parse({ days: "abc" })).toThrow();
    expect(() => analyticsQuerySchema.parse({ days: "7.5" })).toThrow();
  });

  it("falls back to 30 leniently on the page", () => {
    expect(parseAnalyticsQuery({}).days).toBe(30);
    expect(parseAnalyticsQuery({ days: "7" }).days).toBe(7);
    expect(parseAnalyticsQuery({ days: "bogus" }).days).toBe(30);
    expect(parseAnalyticsQuery({ days: "99999" }).days).toBe(30);
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the route runs)                 */
/* ------------------------------------------------------------------ */

describe("analytics RBAC guards", () => {
  it("lets a super admin read the report", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("analytics", "view")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
  });

  it("lets a moderator holding analytics:view read it", async () => {
    signIn(fx.viewId, "moderator", "Analytics Viewer");
    await expect(requirePermission("analytics", "view")).resolves.toMatchObject({
      id: fx.viewId,
    });
  });

  it("denies a moderator without the permission", async () => {
    signIn(fx.outsiderId, "moderator", "Products Moderator");

    const error = await rejection(requirePermission("analytics", "view"));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("analytics:view");
  });

  it("denies customers outright", async () => {
    signIn(fx.customerId, "customer", "Fresh Customer One");

    const error = await rejection(requirePermission("analytics", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("analytics", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

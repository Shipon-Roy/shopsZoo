import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import {
  MAX_REPORT_SPAN_DAYS,
  salesReportQuerySchema,
  parseSalesReportQuery,
} from "@/lib/validations/reports.schema";
import { Category } from "@/models/Category";
import { CodSettlement } from "@/models/CodSettlement";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Role } from "@/models/Role";
import { Shipment } from "@/models/Shipment";
import { User } from "@/models/User";
import {
  getCodSettlementReport,
  getCourierPerformance,
  getRevenueByCategory,
  getSalesReport,
} from "@/services/reports.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover — each
// report runs one or more aggregations per call.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 15 integration tests: the four §13 reports.
 *
 * The fixtures place five orders and five shipments at *fixed* dates
 * with hand-computed totals, so every aggregate has an expected value
 * that does not drift with "now":
 * - sales buckets are zero-filled over an explicit from/to window and
 *   revenue excludes cancelled orders (the Phase 8 convention);
 * - the category join resolves each item's product → category at report
 *   time and parks deleted products in "Uncategorized";
 * - courier stats count booking outcomes from the shipment rows;
 * - the COD report classifies order totals into its three buckets.
 * The RBAC probes run through the real `requirePermission()` guard.
 */

let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  superAdminId: string;
  viewId: string;
  outsiderId: string;
  customerId: string;
  gadgetsId: string;
  booksId: string;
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

const address = {
  fullName: "Reports Fixture",
  phone: "01712-345678",
  addressLine1: "12 Green Road",
  city: "Dhaka",
  district: "Dhaka",
  country: "Bangladesh",
};

/**
 * Five orders at fixed 2026 dates:
 *
 *  O1 2026-01-10 delivered 130 (p1×2 + p2×1)
 *  O2 2026-02-05 processing  90 (p2×3, discount 10)
 *  O3 2026-02-20 cancelled   50 (p1×1, discount 5)  ← excluded everywhere revenue is
 *  O4 2026-03-01 shipped     80 (p3×4)
 *  O5 2026-03-10 pending     60 (p2×2)
 */
async function seedOrders(): Promise<void> {
  await Order.deleteMany({});

  await Order.create([
    {
      orderNumber: "SZ-R000001",
      user: fx.customerId,
      items: [
        { product: fx.p1, name: "Alpha Widget", slug: "alpha-widget", price: 50, qty: 2 },
        { product: fx.p2, name: "Beta Book", slug: "beta-book", price: 30, qty: 1 },
      ],
      subtotal: 130,
      shippingFee: 0,
      total: 130,
      discount: 0,
      paymentMethod: "cod",
      status: "delivered",
      shippingAddress: address,
      placedAt: new Date("2026-01-10T09:00:00.000Z"),
    },
    {
      orderNumber: "SZ-R000002",
      user: fx.customerId,
      items: [
        { product: fx.p2, name: "Beta Book", slug: "beta-book", price: 30, qty: 3 },
      ],
      subtotal: 90,
      shippingFee: 0,
      total: 90,
      discount: 10,
      paymentMethod: "cod",
      status: "processing",
      shippingAddress: address,
      placedAt: new Date("2026-02-05T09:00:00.000Z"),
    },
    {
      orderNumber: "SZ-R000003",
      user: fx.customerId,
      items: [
        { product: fx.p1, name: "Alpha Widget", slug: "alpha-widget", price: 50, qty: 1 },
      ],
      subtotal: 50,
      shippingFee: 0,
      total: 50,
      discount: 5,
      paymentMethod: "cod",
      status: "cancelled",
      shippingAddress: address,
      placedAt: new Date("2026-02-20T09:00:00.000Z"),
    },
    {
      orderNumber: "SZ-R000004",
      user: fx.customerId,
      items: [
        { product: fx.p3, name: "Gamma Gadget", slug: "gamma-gadget", price: 20, qty: 4 },
      ],
      subtotal: 80,
      shippingFee: 0,
      total: 80,
      discount: 0,
      paymentMethod: "cod",
      status: "shipped",
      shippingAddress: address,
      placedAt: new Date("2026-03-01T09:00:00.000Z"),
    },
    {
      orderNumber: "SZ-R000005",
      user: fx.customerId,
      items: [
        { product: fx.p2, name: "Beta Book", slug: "beta-book", price: 30, qty: 2 },
      ],
      subtotal: 60,
      shippingFee: 0,
      total: 60,
      discount: 0,
      paymentMethod: "cod",
      status: "pending",
      shippingAddress: address,
      placedAt: new Date("2026-03-10T09:00:00.000Z"),
    },
  ]);
}

/**
 * Five shipments for the single courier `manual` (the only enum value
 * today): two delivered (12 h and 24 h), one failed, one in transit,
 * one booked — booked 5, delivered 2, failed 1, in transit 2,
 * delivery rate 40%, mean delivery time 18 h.
 */
async function seedShipments(): Promise<void> {
  await Shipment.deleteMany({});

  const orders = await Order.find({}).select("_id").sort({ orderNumber: 1 }).lean();
  const [o1, o2, o3, o4, o5] = orders.map((order) => order._id);

  await Shipment.create([
    {
      order: o1,
      courier: "manual",
      trackingNumber: "TRK-R001",
      status: "delivered",
      bookedAt: new Date("2026-02-01T00:00:00.000Z"),
      deliveredAt: new Date("2026-02-01T12:00:00.000Z"),
    },
    {
      order: o2,
      courier: "manual",
      trackingNumber: "TRK-R002",
      status: "delivered",
      bookedAt: new Date("2026-02-02T00:00:00.000Z"),
      deliveredAt: new Date("2026-02-03T00:00:00.000Z"),
    },
    {
      order: o3,
      courier: "manual",
      trackingNumber: "TRK-R003",
      status: "failed",
      bookedAt: new Date("2026-02-04T00:00:00.000Z"),
    },
    {
      order: o4,
      courier: "manual",
      trackingNumber: "TRK-R004",
      status: "in_transit",
      bookedAt: new Date("2026-02-05T00:00:00.000Z"),
    },
    {
      order: o5,
      courier: "manual",
      trackingNumber: "TRK-R005",
      status: "booked",
      bookedAt: new Date("2026-02-06T00:00:00.000Z"),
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

  await Promise.all([
    Order.deleteMany({}),
    Shipment.deleteMany({}),
    Product.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    CodSettlement.deleteMany({}),
  ]);

  await Promise.all([Order.init(), Shipment.init(), Product.init()]);

  const [gadgets, books] = await Promise.all([
    Category.create({ name: "Gadgets", slug: "gadgets", sortOrder: 1 }),
    Category.create({ name: "Books", slug: "books", sortOrder: 2 }),
  ]);

  const [superAdminRole, modRole, customerRole] = await Promise.all([
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
    Role.create({ key: "customer", name: "Customer" }),
  ]);

  const [superAdmin, viewMod, outsiderMod, customer] = await Promise.all([
    User.create({
      name: "Super Admin",
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: superAdminRole._id,
    }),
    User.create({
      name: "Analytics Viewer",
      email: "analytics-mod@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["analytics:view"],
    }),
    User.create({
      name: "Orders Moderator",
      email: "orders-mod@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["orders:view"],
    }),
    User.create({
      name: "Reports Customer",
      email: "reports-customer@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
  ]);

  const [p1, p2, p3] = await Promise.all([
    Product.create({
      name: "Alpha Widget",
      slug: "alpha-widget",
      description: "Report fixture",
      category: gadgets._id,
      price: 50,
      stock: 50,
      status: "published",
    }),
    Product.create({
      name: "Beta Book",
      slug: "beta-book",
      description: "Report fixture",
      category: books._id,
      price: 30,
      stock: 50,
      status: "published",
    }),
    Product.create({
      name: "Gamma Gadget",
      slug: "gamma-gadget",
      description: "Report fixture",
      category: gadgets._id,
      price: 20,
      stock: 50,
      status: "published",
    }),
  ]);

  fx = {
    superAdminId: superAdmin._id.toString(),
    viewId: viewMod._id.toString(),
    outsiderId: outsiderMod._id.toString(),
    customerId: customer._id.toString(),
    gadgetsId: gadgets._id.toString(),
    booksId: books._id.toString(),
    p1: p1._id.toString(),
    p2: p2._id.toString(),
    p3: p3._id.toString(),
  };

  sessionState.user = null;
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
  await seedShipments();
  // Settlement rows are keyed by order — stale rows from a previous
  // test would otherwise keep counting against freshly seeded orders.
  await CodSettlement.deleteMany({});
});

/* ------------------------------------------------------------------ */
/* getSalesReport                                                      */
/* ------------------------------------------------------------------ */

describe("getSalesReport", () => {
  it("buckets an explicit window monthly, zero-filling empty months", async () => {
    const report = await getSalesReport(
      salesReportQuerySchema.parse({
        period: "monthly",
        from: "2026-01-01",
        to: "2026-03-31",
      }),
    );

    expect(report.period).toBe("monthly");
    expect(report.since.toISOString().slice(0, 10)).toBe("2026-01-01");
    // Inclusive `to` covers the whole UTC day.
    expect(report.until.toISOString().slice(0, 10)).toBe("2026-04-01");

    expect(report.buckets.map((bucket) => bucket.period)).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
    expect(report.buckets[0]).toMatchObject({
      period: "2026-01",
      revenue: 130,
      orders: 1,
      cancelledOrders: 0,
      discount: 0,
    });
    expect(report.buckets[1]).toMatchObject({
      period: "2026-02",
      revenue: 90, // the cancelled 50 earns nothing
      orders: 1,
      cancelledOrders: 1,
      discount: 10,
    });
    expect(report.buckets[2]).toMatchObject({
      period: "2026-03",
      revenue: 140,
      orders: 2,
      cancelledOrders: 0,
      discount: 0,
    });
  });

  it("summarises revenue, orders, discount and AOV with cancelled excluded", async () => {
    const report = await getSalesReport(
      salesReportQuerySchema.parse({
        period: "monthly",
        from: "2026-01-01",
        to: "2026-03-31",
      }),
    );

    expect(report.summary).toEqual({
      revenue: 360, // 130 + 90 + 80 + 60
      orders: 4, // the cancelled order is not a sale
      cancelledOrders: 1,
      discount: 10,
      aov: 90, // 360 / 4
    });
  });

  it("buckets weekly on UTC Mondays with honest empty weeks", async () => {
    const report = await getSalesReport(
      salesReportQuerySchema.parse({
        period: "weekly",
        from: "2026-01-05",
        to: "2026-01-18",
      }),
    );

    expect(report.buckets.map((bucket) => bucket.period)).toEqual([
      "2026-01-05",
      "2026-01-12",
    ]);
    expect(report.buckets[0].revenue).toBe(130); // O1 on 2026-01-10
    expect(report.buckets[1].revenue).toBe(0); // honest zero, not a gap
  });

  it("offers 12 weekly, 12 monthly and 5 yearly buckets by default", async () => {
    const weekly = await getSalesReport(salesReportQuerySchema.parse({ period: "weekly" }));
    const monthly = await getSalesReport(salesReportQuerySchema.parse({ period: "monthly" }));
    const yearly = await getSalesReport(salesReportQuerySchema.parse({ period: "yearly" }));

    expect(weekly.buckets).toHaveLength(12);
    expect(monthly.buckets).toHaveLength(12);
    expect(yearly.buckets).toHaveLength(5);
  });

  it("answers an empty window with zero-filled buckets and zeros", async () => {
    const report = await getSalesReport(
      salesReportQuerySchema.parse({
        period: "monthly",
        from: "2030-01-01",
        to: "2030-03-31",
      }),
    );

    expect(report.buckets).toHaveLength(3);
    expect(report.buckets.every((bucket) => bucket.revenue === 0)).toBe(true);
    expect(report.summary).toEqual({
      revenue: 0,
      orders: 0,
      cancelledOrders: 0,
      discount: 0,
      aov: 0,
    });
  });

  it("rejects a reversed window and a span over the cap", async () => {
    const reversed = await rejection(
      getSalesReport(
        salesReportQuerySchema.parse({ from: "2026-02-01", to: "2026-01-01" }),
      ),
    );
    expect(reversed.statusCode).toBe(400);

    const spanned = await rejection(
      getSalesReport(
        salesReportQuerySchema.parse({ from: "2000-01-01", to: "2026-01-01" }),
      ),
    );
    expect(spanned.statusCode).toBe(400);
    expect(spanned.message).toContain(String(MAX_REPORT_SPAN_DAYS));
  });
});

/* ------------------------------------------------------------------ */
/* getRevenueByCategory                                                */
/* ------------------------------------------------------------------ */

describe("getRevenueByCategory", () => {
  it("splits non-cancelled revenue across the items' current categories", async () => {
    const report = await getRevenueByCategory();

    expect(report.totalRevenue).toBe(360);
    expect(report.totalQty).toBe(12);

    const byName = new Map(report.categories.map((row) => [row.name, row]));
    // Gadgets: p1×2 (100) + p3×4 (80) = 180, qty 6.
    expect(byName.get("Gadgets")).toMatchObject({
      categoryId: fx.gadgetsId,
      revenue: 180,
      qty: 6,
      share: 50,
    });
    // Books: p2 in O1 (30) + O2 (90) + O5 (60) = 180, qty 6.
    expect(byName.get("Books")).toMatchObject({
      categoryId: fx.booksId,
      revenue: 180,
      qty: 6,
      share: 50,
    });
    expect(report.categories).toHaveLength(2);
    expect(
      report.categories.reduce((sum, row) => sum + row.share, 0),
    ).toBeCloseTo(100, 1);
  });

  it("excludes cancelled orders entirely", async () => {
    const report = await getRevenueByCategory();

    // O3 (cancelled, p1×1 = 50) must not appear anywhere.
    const gadgetRow = report.categories.find((row) => row.name === "Gadgets");
    expect(gadgetRow?.revenue).toBe(180); // not 230
  });

  it("parks deleted products in Uncategorized", async () => {
    await Product.deleteOne({ _id: fx.p2 });

    const report = await getRevenueByCategory();

    const byName = new Map(report.categories.map((row) => [row.name, row]));
    expect(byName.get("Uncategorized")).toMatchObject({
      categoryId: null,
      revenue: 180, // every p2 line, category unresolvable now
      qty: 6,
      share: 50,
    });
    expect(byName.has("Books")).toBe(false);
    expect(report.totalRevenue).toBe(360);
  });
});

/* ------------------------------------------------------------------ */
/* getCourierPerformance                                               */
/* ------------------------------------------------------------------ */

describe("getCourierPerformance", () => {
  it("counts booking outcomes and mean delivery time per courier", async () => {
    const report = await getCourierPerformance();

    expect(report.couriers).toHaveLength(1);
    expect(report.couriers[0]).toMatchObject({
      courier: "manual",
      booked: 5,
      delivered: 2,
      failed: 1,
      inTransit: 2, // booked − delivered − failed, honest remainder
      deliveryRate: 40, // 2 / 5
      avgDeliveryHours: 18, // (12 h + 24 h) / 2
    });
    expect(report.totals).toMatchObject({
      booked: 5,
      delivered: 2,
      failed: 1,
      inTransit: 2,
      deliveryRate: 40,
      avgDeliveryHours: 18,
    });
  });

  it("answers an empty collection honestly", async () => {
    await Shipment.deleteMany({});

    const report = await getCourierPerformance();

    expect(report.couriers).toEqual([]);
    expect(report.totals).toEqual({
      booked: 0,
      delivered: 0,
      failed: 0,
      inTransit: 0,
      deliveryRate: 0,
      avgDeliveryHours: null,
    });
  });
});

/* ------------------------------------------------------------------ */
/* getCodSettlementReport                                              */
/* ------------------------------------------------------------------ */

describe("getCodSettlementReport", () => {
  it("classifies every COD order into its settlement bucket", async () => {
    const report = await getCodSettlementReport();

    expect(report.summary.orders).toBe(5);
    expect(report.summary.value).toBe(410); // 130 + 90 + 50 + 80 + 60

    // pending + processing + shipped are still out with the courier.
    expect(report.summary.collectible).toEqual({ orders: 3, value: 230 });
    // Delivered cash is held awaiting remittance.
    expect(report.summary.awaitingRemittance).toEqual({ orders: 1, value: 130 });
    // Cancelled (and returned) orders settle nothing.
    expect(report.summary.noSettlement).toEqual({ orders: 1, value: 50 });

    expect(report.byStatus).toEqual([
      { status: "cancelled", orders: 1, value: 50 },
      { status: "delivered", orders: 1, value: 130 },
      { status: "pending", orders: 1, value: 60 },
      { status: "processing", orders: 1, value: 90 },
      { status: "shipped", orders: 1, value: 80 },
    ]);
  });

  it("buckets add up to the total — nothing is invented or lost", async () => {
    const report = await getCodSettlementReport();

    const bucketOrders =
      report.summary.collectible.orders +
      report.summary.awaitingRemittance.orders +
      report.summary.noSettlement.orders;
    const bucketValue =
      report.summary.collectible.value +
      report.summary.awaitingRemittance.value +
      report.summary.noSettlement.value;

    expect(bucketOrders).toBe(report.summary.orders);
    expect(bucketValue).toBeCloseTo(report.summary.value, 2);
  });

  it("reconciles the classification against real settlement records (Phase 16)", async () => {
    // One record per non-pending seed order: O1 delivered → collected,
    // O2 processing → open, O3 cancelled → void, O4 shipped → remitted.
    // O5 (pending, 60) deliberately has NO row — the honest gap.
    const byNumber = async (orderNumber: string) => {
      const doc = await Order.findOne({ orderNumber })
        .select("_id")
        .lean();
      return doc!._id;
    };

    await CodSettlement.create([
      {
        order: await byNumber("SZ-R000002"),
        orderNumber: "SZ-R000002",
        amount: 90,
        status: "open",
      },
      {
        order: await byNumber("SZ-R000001"),
        orderNumber: "SZ-R000001",
        amount: 130,
        status: "collected",
      },
      {
        order: await byNumber("SZ-R000003"),
        orderNumber: "SZ-R000003",
        amount: 50,
        status: "void",
      },
      {
        order: await byNumber("SZ-R000004"),
        orderNumber: "SZ-R000004",
        amount: 80,
        status: "remitted",
      },
    ]);

    const report = await getCodSettlementReport();

    expect(report.settlements).toEqual({
      open: { orders: 1, value: 90 },
      collected: { orders: 1, value: 130 },
      remitted: { orders: 1, value: 80 },
      void: { orders: 1, value: 50 },
      unrecorded: { orders: 1, value: 60 },
    });

    // With a record for every seed order (including the cancelled one)
    // the two views must agree: recorded + unrecorded = every COD order.
    const recorded =
      report.settlements.open.orders +
      report.settlements.collected.orders +
      report.settlements.remitted.orders +
      report.settlements.void.orders;
    expect(recorded + report.settlements.unrecorded.orders).toBe(
      report.summary.orders,
    );
  });
});

/* ------------------------------------------------------------------ */
/* Query schema (the route's strict parse + the page's lenient parse)  */
/* ------------------------------------------------------------------ */

describe("sales report query schema", () => {
  it("defaults to monthly with no window override", () => {
    const parsed = salesReportQuerySchema.parse({});
    expect(parsed.period).toBe("monthly");
    expect(parsed.from).toBeUndefined();
    expect(parsed.to).toBeUndefined();
  });

  it("rejects invalid params strictly", () => {
    expect(() => salesReportQuerySchema.parse({ period: "daily" })).toThrow();
    expect(() => salesReportQuerySchema.parse({ from: "01-01-2026" })).toThrow();
    expect(() => salesReportQuerySchema.parse({ to: "2026/01/01" })).toThrow();
  });

  it("falls back leniently on the period", () => {
    expect(parseSalesReportQuery({}).period).toBe("monthly");
    expect(parseSalesReportQuery({ period: "weekly" }).period).toBe("weekly");
    expect(parseSalesReportQuery({ period: "hourly" }).period).toBe("monthly");
    expect(parseSalesReportQuery({ from: "2026-01-01" }).from).toBe("2026-01-01");
    expect(parseSalesReportQuery({ from: "bogus" }).from).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the routes run)                 */
/* ------------------------------------------------------------------ */

describe("report RBAC guards", () => {
  it("lets a super admin read the reports", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("analytics", "view")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
  });

  it("lets a moderator holding analytics:view read them", async () => {
    signIn(fx.viewId, "moderator", "Analytics Viewer");
    await expect(requirePermission("analytics", "view")).resolves.toMatchObject({
      id: fx.viewId,
    });
  });

  it("denies a moderator without the permission", async () => {
    signIn(fx.outsiderId, "moderator", "Orders Moderator");

    const error = await rejection(requirePermission("analytics", "view"));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("analytics:view");
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("analytics", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

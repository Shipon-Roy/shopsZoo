import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, NotFoundError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import {
  bookShipmentSchema,
  listShipmentsQuerySchema,
  setShipmentStatusSchema,
} from "@/lib/validations/shipment.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { Shipment } from "@/models/Shipment";
import { User } from "@/models/User";
import { getCustomerOrderByNumber } from "@/services/orders.service";
import { getOrderAdmin } from "@/services/orders-admin.service";
import {
  bookShipment,
  getPublicTracking,
  getShipmentByOrder,
  listShipments,
  updateShipmentStatus,
} from "@/services/shipments.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover. The
// booking/transition tests perform several sequential writes (check +
// insert + audit + re-read), so they get a wider window.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 7 integration tests: courier shipments.
 *
 * Covers booking (adapter call, state preconditions, one-per-order
 * including the lost race), the courier state machine (no-op /
 * illegal-jump 400 with `details.allowed`, conditional-update 409,
 * delivered terminal), the queue list, shipment embedding in both
 * order detail views, the public tracking read (Phase 16 — §7:
 * session-free, minimal fields), and the RBAC split (`orders:create_shipment` to
 * book, `courier:view` to read, `courier:manage_delivery` to move).
 * Permission probes run through the real `requirePermission()` guard
 * with a mocked session, so the RBAC rules asserted here are the same
 * ones the routes execute.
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
  /** Customer role — assigned to the buyer. */
  roleId: string;
  productId: string;
  buyerId: string;
  superAdminId: string;
  /** Moderator with `orders:create_shipment` only. */
  bookerId: string;
  /** Moderator with `courier:manage_delivery` only. */
  trackerId: string;
  /** Moderator with `courier:view` only. */
  viewerId: string;
  /** Moderator with no shipment permissions at all. */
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

/** Places an order for the fixture buyer in the requested status. */
async function makeOrder(
  status: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; orderNumber: string }> {
  seq += 1;
  const orderNumber = `SZ-S${String(700000 + seq).padStart(6, "0")}`;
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
      fullName: "Shipment Buyer",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
      district: "Dhaka",
      country: "Bangladesh",
    },
    statusHistory: [{ status, at: new Date(), byName: "Shipment Buyer" }],
    ...overrides,
  });
  return { id: doc._id.toString(), orderNumber };
}

/** Books a shipment for an order as the super admin. */
async function book(orderId: string) {
  return bookShipment(orderId, bookShipmentSchema.parse({}), superAdminActor());
}

/** Walks a booked shipment to `target` one legal step at a time. */
async function advance(shipmentId: string, target: string): Promise<void> {
  const path: Record<string, string[]> = {
    in_transit: ["in_transit"],
    out_for_delivery: ["in_transit", "out_for_delivery"],
    delivered: ["in_transit", "out_for_delivery", "delivered"],
  };
  for (const status of path[target] ?? []) {
    await updateShipmentStatus(
      shipmentId,
      setShipmentStatusSchema.parse({ status }),
      superAdminActor(),
    );
  }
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
  ]);

  await Promise.all([Shipment.init(), Order.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const product = await Product.create({
    name: "Shippable Gadget",
    slug: "shippable-gadget",
    description: "Fixture for the shipment suite",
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

  const [buyer, superAdmin, booker, tracker, viewer, outsider] =
    await Promise.all([
      User.create({
        name: "Shipment Buyer",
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
        name: "Shipment Booker",
        email: "booker@shopszoo.test",
        password: "x".repeat(60),
        role: modRole._id,
        permissions: ["orders:create_shipment"],
      }),
      User.create({
        name: "Shipment Tracker",
        email: "tracker@shopszoo.test",
        password: "x".repeat(60),
        role: modRole._id,
        permissions: ["courier:manage_delivery"],
      }),
      User.create({
        name: "Shipment Viewer",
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
    bookerId: booker._id.toString(),
    trackerId: tracker._id.toString(),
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
  ]);
});

/* ------------------------------------------------------------------ */
/* Booking                                                             */
/* ------------------------------------------------------------------ */

describe("bookShipment", () => {
  it("books a processing order through the manual adapter", async () => {
    const order = await makeOrder("processing");

    const view = await book(order.id);

    expect(view).toMatchObject({
      courier: "manual",
      status: "booked",
      statusHistory: [
        { status: "booked", byName: "Super Admin" },
      ],
    });
    expect(view.trackingNumber).toMatch(/^SZ-[0-9a-f]{16}$/);
    expect(view.bookedAt).toBeInstanceOf(Date);

    const stored = await Shipment.findOne({ order: order.id }).lean();
    expect(stored?.trackingNumber).toBe(view.trackingNumber);

    const log = await ActivityLog.findOne({ targetId: view.id }).lean();
    expect(log).not.toBeNull();
    expect(String(log?.actor)).toBe(fx.superAdminId);
    expect(log?.action).toBe("created");
    expect(log?.module).toBe("courier");
    expect(log?.targetModel).toBe("Shipment");
    expect(log?.metadata?.["orderNumber"]).toBe(order.orderNumber);
  });

  it("books confirmed and shipped orders too", async () => {
    const confirmed = await makeOrder("confirmed");
    const shipped = await makeOrder("shipped");

    await expect(book(confirmed.id)).resolves.toMatchObject({ status: "booked" });
    await expect(book(shipped.id)).resolves.toMatchObject({ status: "booked" });
  });

  it("answers 404 for an unknown order", async () => {
    const error = await rejection(book("000000000000000000000099"));
    expect(error.statusCode).toBe(404);
    expect(await Shipment.countDocuments({})).toBe(0);
  });

  it("refuses an unconfirmed order with 400", async () => {
    const order = await makeOrder("pending");

    const error = await rejection(book(order.id));

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("Confirm the order");
    expect(await Shipment.countDocuments({})).toBe(0);
  });

  it("refuses terminal orders with 400", async () => {
    const delivered = await makeOrder("delivered");
    const cancelled = await makeOrder("cancelled");

    expect((await rejection(book(delivered.id))).statusCode).toBe(400);
    expect((await rejection(book(cancelled.id))).statusCode).toBe(400);
    expect(await Shipment.countDocuments({})).toBe(0);
  });

  it("answers 409 when the order already has a shipment", async () => {
    const order = await makeOrder("processing");
    await book(order.id);

    const error = await rejection(book(order.id));

    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("already has a shipment");
    expect(await Shipment.countDocuments({})).toBe(1);
  });

  it("answers 409 when the insert loses the race", async () => {
    const order = await makeOrder("processing");

    const spy = vi
      .spyOn(Shipment, "create")
      .mockRejectedValueOnce({ code: 11000 } as never);

    const error = await rejection(book(order.id));
    spy.mockRestore();

    expect(error.statusCode).toBe(409);
    expect(await Shipment.countDocuments({})).toBe(0);
    expect(await ActivityLog.countDocuments({})).toBe(0);
  });

  it("embeds the shipment in both order detail views", async () => {
    const order = await makeOrder("processing");
    const booked = await book(order.id);

    const admin = await getOrderAdmin(order.id);
    expect(admin.shipment).toMatchObject({
      id: booked.id,
      trackingNumber: booked.trackingNumber,
      status: "booked",
    });

    const customer = await getCustomerOrderByNumber(fx.buyerId, order.orderNumber);
    expect(customer.shipment).toMatchObject({
      id: booked.id,
      trackingNumber: booked.trackingNumber,
    });
  });

  it("shows a null shipment on an order nobody booked for", async () => {
    const order = await makeOrder("processing");

    expect(await getShipmentByOrder(order.id)).toBeNull();

    const admin = await getOrderAdmin(order.id);
    expect(admin.shipment).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Status transition                                                   */
/* ------------------------------------------------------------------ */

describe("updateShipmentStatus", () => {
  it("advances booked → in_transit with history and an audit entry", async () => {
    const order = await makeOrder("processing");
    const shipment = await book(order.id);

    const view = await updateShipmentStatus(
      shipment.id,
      setShipmentStatusSchema.parse({ status: "in_transit", note: "Picked up" }),
      superAdminActor(),
    );

    expect(view.status).toBe("in_transit");
    expect(view.statusHistory).toHaveLength(2);
    expect(view.statusHistory[1]).toMatchObject({
      status: "in_transit",
      byName: "Super Admin",
      note: "Picked up",
    });
    expect(view.deliveredAt).toBeUndefined();

    const log = await ActivityLog.findOne({
      targetId: shipment.id,
      action: "status_changed",
    }).lean();
    expect(log).not.toBeNull();
    expect(String(log?.actor)).toBe(fx.superAdminId);
    expect(log?.action).toBe("status_changed");
    expect(log?.module).toBe("courier");
    expect(log?.description).toContain("booked → in_transit");
    expect(log?.metadata?.["from"]).toBe("booked");
    expect(log?.metadata?.["to"]).toBe("in_transit");
    expect(log?.metadata?.["orderNumber"]).toBe(order.orderNumber);
  });

  it("stamps deliveredAt when the shipment is delivered", async () => {
    const order = await makeOrder("processing");
    const shipment = await book(order.id);

    await advance(shipment.id, "delivered");

    const fresh = await getShipmentByOrder(order.id);
    expect(fresh?.status).toBe("delivered");
    expect(fresh?.deliveredAt).toBeInstanceOf(Date);
    expect(fresh?.statusHistory.map((entry) => entry.status)).toEqual([
      "booked",
      "in_transit",
      "out_for_delivery",
      "delivered",
    ]);
  });

  it("answers 400 for a no-op transition", async () => {
    const order = await makeOrder("processing");
    const shipment = await book(order.id);
    await advance(shipment.id, "in_transit");

    // The advance above wrote one legitimate audit row; the no-op must
    // not add another.
    const auditRows = await ActivityLog.countDocuments({
      action: "status_changed",
    });

    const error = await rejection(
      updateShipmentStatus(
        shipment.id,
        setShipmentStatusSchema.parse({ status: "in_transit" }),
        superAdminActor(),
      ),
    );

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain('already "in_transit"');
    expect(await ActivityLog.countDocuments({ action: "status_changed" })).toBe(auditRows);
  });

  it("answers 400 with allowed targets for an illegal jump", async () => {
    const order = await makeOrder("processing");
    const shipment = await book(order.id);

    // booked → delivered skips every stage; the service is called
    // directly because the route schema rejects unknown targets first.
    const error = await rejection(
      updateShipmentStatus(
        shipment.id,
        setShipmentStatusSchema.parse({ status: "delivered" }),
        superAdminActor(),
      ),
    );

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain('from "booked" to "delivered"');
    expect(error.details).toEqual({ allowed: ["in_transit", "failed"] });

    const fresh = await Shipment.findById(shipment.id).lean();
    expect(fresh?.status).toBe("booked");
  });

  it("answers 409 when someone else moves it first", async () => {
    const order = await makeOrder("processing");
    const shipment = await book(order.id);

    const spy = vi
      .spyOn(Shipment, "findOneAndUpdate")
      .mockResolvedValueOnce(null as never);

    const error = await rejection(
      updateShipmentStatus(
        shipment.id,
        setShipmentStatusSchema.parse({ status: "in_transit" }),
        superAdminActor(),
      ),
    );
    spy.mockRestore();

    expect(error.statusCode).toBe(409);

    const fresh = await Shipment.findById(shipment.id).lean();
    expect(fresh?.status).toBe("booked");
    expect(await ActivityLog.countDocuments({ action: "status_changed" })).toBe(0);
  });

  it("keeps delivered terminal", async () => {
    const order = await makeOrder("processing");
    const shipment = await book(order.id);
    await advance(shipment.id, "delivered");

    const error = await rejection(
      updateShipmentStatus(
        shipment.id,
        setShipmentStatusSchema.parse({ status: "in_transit" }),
        superAdminActor(),
      ),
    );

    expect(error.statusCode).toBe(400);
    expect(error.details).toEqual({ allowed: [] });

    const fresh = await Shipment.findById(shipment.id).lean();
    expect(fresh?.status).toBe("delivered");
  });

  it("answers 404 for an unknown shipment", async () => {
    const error = await rejection(
      updateShipmentStatus(
        "000000000000000000000098",
        setShipmentStatusSchema.parse({ status: "in_transit" }),
        superAdminActor(),
      ),
    );
    expect(error.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Queue list                                                          */
/* ------------------------------------------------------------------ */

describe("listShipments", () => {
  it("lists newest first with order labels", async () => {
    const first = await makeOrder("processing");
    const second = await makeOrder("shipped");
    const older = await book(first.id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newer = await book(second.id);

    const { items, meta } = await listShipments(listShipmentsQuerySchema.parse({}));

    expect(meta.total).toBe(2);
    expect(items.map((item) => item.id)).toEqual([newer.id, older.id]);
    expect(items[0].order).toMatchObject({
      id: second.id,
      orderNumber: second.orderNumber,
      status: "shipped",
    });
  });

  it("filters by shipment status", async () => {
    const moving = await makeOrder("processing");
    const resting = await makeOrder("processing");
    const shipped = await book(moving.id);
    await book(resting.id);
    await advance(shipped.id, "in_transit");

    const inTransit = await listShipments(
      listShipmentsQuerySchema.parse({ status: "in_transit" }),
    );
    expect(inTransit.items).toHaveLength(1);
    expect(inTransit.items[0].id).toBe(shipped.id);

    const booked = await listShipments(
      listShipmentsQuerySchema.parse({ status: "booked" }),
    );
    expect(booked.items).toHaveLength(1);

    const all = await listShipments(listShipmentsQuerySchema.parse({ status: "all" }));
    expect(all.meta.total).toBe(2);
  });

  it("searches by tracking number and order number", async () => {
    const order = await makeOrder("processing");
    const shipment = await book(order.id);

    const byTracking = await listShipments(
      listShipmentsQuerySchema.parse({ q: shipment.trackingNumber }),
    );
    expect(byTracking.items.map((item) => item.id)).toEqual([shipment.id]);

    const byOrder = await listShipments(
      listShipmentsQuerySchema.parse({ q: order.orderNumber }),
    );
    expect(byOrder.items.map((item) => item.id)).toEqual([shipment.id]);

    const noMatch = await listShipments(
      listShipmentsQuerySchema.parse({ q: "nobody-home" }),
    );
    expect(noMatch.items).toHaveLength(0);
  });

  it("treats regex metacharacters in q as literals", async () => {
    const order = await makeOrder("processing");
    await book(order.id);

    const weird = await listShipments(
      listShipmentsQuerySchema.parse({ q: "SZ-(" }),
    );
    expect(weird.items).toHaveLength(0);
  });

  it("paginates with honest meta", async () => {
    for (let i = 0; i < 3; i++) {
      const order = await makeOrder("processing");
      await book(order.id);
    }

    const page1 = await listShipments(
      listShipmentsQuerySchema.parse({ page: 1, limit: 2 }),
    );
    const page2 = await listShipments(
      listShipmentsQuerySchema.parse({ page: 2, limit: 2 }),
    );

    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(1);
    expect(page1.meta.hasNextPage).toBe(true);
    expect(page2.meta.hasPrevPage).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the routes run)                 */
/* ------------------------------------------------------------------ */

describe("shipment RBAC guards", () => {
  it("lets a super admin through every shipment permission", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("orders", "create_shipment")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
    await expect(requirePermission("courier", "view")).resolves.toBeTruthy();
    await expect(requirePermission("courier", "manage_delivery")).resolves.toBeTruthy();
  });

  it("lets a booking-only moderator book, but not read or move", async () => {
    signIn(fx.bookerId, "moderator", "Shipment Booker");

    await expect(requirePermission("orders", "create_shipment")).resolves.toMatchObject({
      id: fx.bookerId,
    });

    expect((await rejection(requirePermission("courier", "view"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("courier", "manage_delivery"))).statusCode).toBe(403);
  });

  it("lets a tracking-only moderator move shipments, but not book or read", async () => {
    signIn(fx.trackerId, "moderator", "Shipment Tracker");

    await expect(requirePermission("courier", "manage_delivery")).resolves.toBeTruthy();

    expect((await rejection(requirePermission("orders", "create_shipment"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("courier", "view"))).statusCode).toBe(403);
  });

  it("lets a view-only moderator read the queue, but not book or move", async () => {
    signIn(fx.viewerId, "moderator", "Shipment Viewer");

    await expect(requirePermission("courier", "view")).resolves.toMatchObject({
      id: fx.viewerId,
    });

    expect((await rejection(requirePermission("orders", "create_shipment"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("courier", "manage_delivery"))).statusCode).toBe(403);
  });

  it("denies a moderator with no shipment permissions", async () => {
    signIn(fx.outsiderId, "moderator", "Outsider Moderator");

    for (const [module, action] of [
      ["orders", "create_shipment"],
      ["courier", "view"],
      ["courier", "manage_delivery"],
    ] as const) {
      const error = await rejection(requirePermission(module, action));
      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error.statusCode).toBe(403);
      expect(error.message).toContain(`${module}:${action}`);
    }
  });

  it("denies customers outright", async () => {
    signIn(fx.buyerId, "customer", "Shipment Buyer");

    const error = await rejection(requirePermission("courier", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("courier", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
/* Public tracking (Phase 16 — §7)                                     */
/* ------------------------------------------------------------------ */

describe("getPublicTracking", () => {
  it("answers without a session and exposes only the public fields", async () => {
    sessionState.user = null; // possession of the number is the credential

    const order = await makeOrder("processing");
    const view = await book(order.id);
    await advance(view.id, "delivered");

    const tracking = await getPublicTracking(view.trackingNumber);

    expect(tracking).toMatchObject({
      trackingNumber: view.trackingNumber,
      courier: "manual",
      status: "delivered",
    });
    expect(tracking.bookedAt).toBeInstanceOf(Date);
    expect(tracking.deliveredAt).toBeInstanceOf(Date);

    // Exactly these keys — no order linkage, no shipment id, no staff
    // names or internal notes anywhere in the response.
    expect(Object.keys(tracking).sort()).toEqual([
      "bookedAt",
      "courier",
      "deliveredAt",
      "status",
      "statusHistory",
      "trackingNumber",
    ]);
    expect(tracking.statusHistory.length).toBeGreaterThan(0);
    for (const entry of tracking.statusHistory) {
      expect(Object.keys(entry).sort()).toEqual(["at", "status"]);
      expect(entry.at).toBeInstanceOf(Date);
    }

    // The document itself still has the private fields — the view,
    // not the store, is what withholds them.
    const stored = await Shipment.findOne({
      trackingNumber: view.trackingNumber,
    }).lean();
    expect(stored?.order.toString()).toBe(order.id);
    expect(stored?.statusHistory[0].byName).toBe("Super Admin");
  });

  it("answers 404 for an unknown tracking number", async () => {
    const error = await rejection(getPublicTracking("SZ-ffffffffffffffff"));

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);
    expect(error.message).toContain("Tracking number");
  });
});

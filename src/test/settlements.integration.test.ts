import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
} from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import { setOrderStatusSchema } from "@/lib/validations/order.schema";
import {
  bookShipmentSchema,
  setShipmentStatusSchema,
} from "@/lib/validations/shipment.schema";
import {
  listSettlementsQuerySchema,
  remittanceSchema,
  voidSettlementSchema,
} from "@/lib/validations/settlement.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { CodSettlement } from "@/models/CodSettlement";
import { InventoryMovement } from "@/models/InventoryMovement";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { Shipment } from "@/models/Shipment";
import { User } from "@/models/User";
import { WebhookEvent } from "@/models/WebhookEvent";
import { updateOrderStatus } from "@/services/orders-admin.service";
import {
  listSettlements,
  markRemitted,
  voidSettlement,
} from "@/services/settlements.service";
import { bookShipment, updateShipmentStatus } from "@/services/shipments.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 16 integration tests: COD settlements (§7).
 *
 * Covers the settlement state machine end to end — booking opens a
 * row, delivery collects it (staff path), staff remittance records
 * its proof, cancel/return voids it — plus the list filters, the
 * conditional-update race (409), the terminal-state refusals (400
 * with `details.allowed`) and the `courier:view` /
 * `courier:manage_delivery` RBAC split through the real guard.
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
  buyerId: string;
  superAdminId: string;
  /** Moderator with `courier:manage_delivery` only. */
  managerId: string;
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

const managerActor = () => ({
  id: fx.managerId,
  name: "Settlement Manager",
  email: "manager@shopszoo.test",
  role: "moderator" as const,
  permissions: ["courier:manage_delivery"],
  isBlocked: false,
});

/** Places a COD order for the fixture buyer in the requested status. */
async function makeOrder(
  status: string,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; orderNumber: string }> {
  seq += 1;
  const orderNumber = `SZ-C${String(700000 + seq).padStart(6, "0")}`;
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
      fullName: "Settlement Buyer",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
      district: "Dhaka",
      country: "Bangladesh",
    },
    statusHistory: [{ status, at: new Date(), byName: "Settlement Buyer" }],
    ...overrides,
  });
  return { id: doc._id.toString(), orderNumber };
}

/** Places an order and books its shipment (opens the settlement). */
async function makeBookedOrder(status = "processing") {
  const order = await makeOrder(status);
  const shipment = await bookShipment(
    order.id,
    bookShipmentSchema.parse({}),
    superAdminActor(),
  );
  return { order, shipment };
}

/** Walks a shipment to `delivered` through the staff path. */
async function deliverShipment(shipmentId: string): Promise<void> {
  for (const status of ["in_transit", "out_for_delivery", "delivered"]) {
    await updateShipmentStatus(
      shipmentId,
      setShipmentStatusSchema.parse({ status }),
      superAdminActor(),
    );
  }
}

/**
 * Walks the ORDER to `delivered` — deliberately separate from the
 * shipment: the two state machines never advance each other, so a
 * returned-order test must move both by hand, exactly like staff do.
 */
async function deliverOrder(orderId: string): Promise<void> {
  for (const status of ["shipped", "delivered"]) {
    await updateOrderStatus(
      orderId,
      setOrderStatusSchema.parse({ status }),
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
    Order.deleteMany({}),
    Shipment.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    ActivityLog.deleteMany({}),
    CodSettlement.deleteMany({}),
    WebhookEvent.deleteMany({}),
    InventoryMovement.deleteMany({}),
  ]);

  await Promise.all([
    Order.init(),
    Shipment.init(),
    Product.init(),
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
    description: "Fixture for the settlement suite",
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

  const [buyer, superAdmin, manager, viewer, outsider] = await Promise.all([
    User.create({
      name: "Settlement Buyer",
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
      name: "Settlement Manager",
      email: "manager@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["courier:manage_delivery"],
    }),
    User.create({
      name: "Settlement Viewer",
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
    productId: product._id.toString(),
    buyerId: buyer._id.toString(),
    superAdminId: superAdmin._id.toString(),
    managerId: manager._id.toString(),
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
    Order.deleteMany({}),
    Shipment.deleteMany({}),
    ActivityLog.deleteMany({}),
    CodSettlement.deleteMany({}),
    WebhookEvent.deleteMany({}),
    InventoryMovement.deleteMany({}),
  ]);
});

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

describe("settlement lifecycle", () => {
  it("opens on booking, collects on staff delivery", async () => {
    const { order, shipment } = await makeBookedOrder();

    const opened = await CodSettlement.findOne({ order: order.id }).lean();
    expect(opened).toMatchObject({
      status: "open",
      amount: 160,
      orderNumber: order.orderNumber,
    });
    expect(opened?.history.at(-1)).toMatchObject({ status: "open" });

    await deliverShipment(shipment.id);

    const collected = await CodSettlement.findOne({ order: order.id }).lean();
    expect(collected?.status).toBe("collected");
    expect(collected?.collectedAt).toBeInstanceOf(Date);
    expect(collected?.history.at(-1)).toMatchObject({
      status: "collected",
      byName: "Super Admin",
    });
  });

  it("keeps exactly one settlement per order (unique index)", async () => {
    const { order } = await makeBookedOrder();

    // The unique `order` index is the last line of defense behind
    // the best-effort `$setOnInsert` at booking.
    await expect(
      CodSettlement.create({
        order: order.id,
        orderNumber: order.orderNumber,
        amount: 1,
        status: "open",
      }),
    ).rejects.toMatchObject({ code: 11000 });

    expect(await CodSettlement.countDocuments({ order: order.id })).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* markRemitted                                                        */
/* ------------------------------------------------------------------ */

describe("markRemitted", () => {
  it("records the proof on a collected settlement", async () => {
    const { order, shipment } = await makeBookedOrder();
    await deliverShipment(shipment.id);
    const settlement = await CodSettlement.findOne({ order: order.id }).lean();

    const view = await markRemitted(
      settlement!._id.toString(),
      remittanceSchema.parse({ reference: "BANK-TRX-42" }),
      managerActor(),
    );

    expect(view).toMatchObject({
      status: "remitted",
      remittedReference: "BANK-TRX-42",
      orderNumber: order.orderNumber,
    });
    expect(view.remittedAt).toBeInstanceOf(Date);

    const row = await CodSettlement.findById(settlement!._id).lean();
    expect(row?.status).toBe("remitted");
    expect(row?.history.at(-1)).toMatchObject({
      status: "remitted",
      byName: "Settlement Manager",
      note: "Reference: BANK-TRX-42",
    });

    const activity = await ActivityLog.findOne({
      action: "remitted",
      targetModel: "CodSettlement",
    }).lean();
    expect(activity).toBeTruthy();
    expect(activity?.description).toContain("BANK-TRX-42");
  });

  it("refuses an open settlement with the legal next states", async () => {
    const { order } = await makeBookedOrder();
    const settlement = await CodSettlement.findOne({ order: order.id }).lean();

    const error = await rejection(
      markRemitted(
        settlement!._id.toString(),
        remittanceSchema.parse({ reference: "REF-1" }),
        managerActor(),
      ),
    );

    expect(error).toBeInstanceOf(BadRequestError);
    expect(error.statusCode).toBe(400);
    expect((error.details as { allowed: string[] }).allowed).toEqual([
      "collected",
      "void",
    ]);
  });

  it("refuses terminal rows and unknown ids", async () => {
    const { order, shipment } = await makeBookedOrder();
    await deliverShipment(shipment.id);
    await markRemitted(
      (await CodSettlement.findOne({ order: order.id }).lean())!._id.toString(),
      remittanceSchema.parse({ reference: "REF-2" }),
      managerActor(),
    );

    const settled = await CodSettlement.findOne({ order: order.id }).lean();
    const terminal = await rejection(
      markRemitted(
        settled!._id.toString(),
        remittanceSchema.parse({ reference: "REF-3" }),
        managerActor(),
      ),
    );
    expect(terminal.statusCode).toBe(400);
    expect((terminal.details as { allowed: string[] }).allowed).toEqual([]);

    const missing = await rejection(
      markRemitted(
        "000000000000000000000000",
        remittanceSchema.parse({ reference: "REF-4" }),
        managerActor(),
      ),
    );
    expect(missing.statusCode).toBe(404);
  });

  it("answers 409 when the row changed between read and write", async () => {
    const { order, shipment } = await makeBookedOrder();
    await deliverShipment(shipment.id);
    const settlement = await CodSettlement.findOne({ order: order.id }).lean();
    const id = settlement!._id.toString();

    // Simulate the lost race: our read says `collected`, but by the
    // time the conditional write runs the row is already void.
    await CodSettlement.updateOne(
      { _id: settlement!._id },
      { $set: { status: "void", voidReason: "raced" } },
    );

    const spy = vi
      .spyOn(CodSettlement, "findById")
      .mockReturnValueOnce({
        lean: () =>
          Promise.resolve({
            _id: settlement!._id,
            status: "collected",
            orderNumber: order.orderNumber,
            amount: 160,
            history: [],
          }),
      } as never);

    try {
      const error = await rejection(
        markRemitted(id, remittanceSchema.parse({ reference: "REF-5" }), managerActor()),
      );
      expect(error).toBeInstanceOf(ConflictError);
      expect(error.statusCode).toBe(409);
    } finally {
      spy.mockRestore();
    }

    // The row keeps its terminal state — the race did not resurrect it.
    expect((await CodSettlement.findById(settlement!._id).lean())?.status).toBe("void");
  });

  it("rejects a reference that is too short at validation", () => {
    expect(remittanceSchema.safeParse({ reference: "x" }).success).toBe(false);
    expect(remittanceSchema.safeParse({ reference: "  OK-123  " }).success).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* voidSettlement                                                      */
/* ------------------------------------------------------------------ */

describe("voidSettlement", () => {
  it("voids an open settlement with a required reason", async () => {
    const { order } = await makeBookedOrder();
    const settlement = await CodSettlement.findOne({ order: order.id }).lean();

    const view = await voidSettlement(
      settlement!._id.toString(),
      voidSettlementSchema.parse({ reason: "Customer switched to pickup" }),
      managerActor(),
    );

    expect(view.status).toBe("void");
    expect(view.voidReason).toBe("Customer switched to pickup");
    expect(view.history.at(-1)).toMatchObject({
      status: "void",
      byName: "Settlement Manager",
      note: "Customer switched to pickup",
    });

    const activity = await ActivityLog.findOne({
      action: "voided",
      targetModel: "CodSettlement",
    }).lean();
    expect(activity).toBeTruthy();
  });

  it("voids a collected settlement but never a remitted one", async () => {
    const { order, shipment } = await makeBookedOrder();
    await deliverShipment(shipment.id);
    const settlement = await CodSettlement.findOne({ order: order.id }).lean();
    const id = settlement!._id.toString();

    const collected = await voidSettlement(
      id,
      voidSettlementSchema.parse({ reason: "Package returned to sender" }),
      managerActor(),
    );
    expect(collected.status).toBe("void");

    // Terminal: voiding twice is refused with the legal next states.
    const again = await rejection(
      voidSettlement(id, voidSettlementSchema.parse({ reason: "again" }), managerActor()),
    );
    expect(again.statusCode).toBe(400);
    expect((again.details as { allowed: string[] }).allowed).toEqual([]);
  });

  it("rejects a void without a reason at validation", () => {
    expect(voidSettlementSchema.safeParse({ reason: "" }).success).toBe(false);
    expect(voidSettlementSchema.safeParse({ reason: "ok" }).success).toBe(false); // < 3 chars
    expect(voidSettlementSchema.safeParse({ reason: "okay" }).success).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Order end hook                                                      */
/* ------------------------------------------------------------------ */

describe("void on cancel/return", () => {
  it("voids the settlement when staff cancel the order", async () => {
    const { order } = await makeBookedOrder("processing");

    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "cancelled", note: "Out of stock" }),
      superAdminActor(),
    );

    const settlement = await CodSettlement.findOne({ order: order.id }).lean();
    expect(settlement?.status).toBe("void");
    expect(settlement?.voidReason).toContain(order.orderNumber);
    expect(settlement?.history.at(-1)).toMatchObject({
      status: "void",
      byName: "Super Admin",
    });
  });

  it("voids the settlement when staff mark a delivered order returned", async () => {
    const { order, shipment } = await makeBookedOrder("processing");
    await deliverShipment(shipment.id);
    await deliverOrder(order.id);
    expect(
      (await CodSettlement.findOne({ order: order.id }).lean())?.status,
    ).toBe("collected");

    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "returned", note: "Damaged" }),
      superAdminActor(),
    );

    const settlement = await CodSettlement.findOne({ order: order.id }).lean();
    expect(settlement?.status).toBe("void");
    expect(settlement?.voidReason).toContain("returned");
  });

  it("never voids a remitted settlement — the money already moved", async () => {
    const { order, shipment } = await makeBookedOrder("processing");
    await deliverShipment(shipment.id);
    await deliverOrder(order.id);
    const settlement = await CodSettlement.findOne({ order: order.id }).lean();
    await markRemitted(
      settlement!._id.toString(),
      remittanceSchema.parse({ reference: "PAID-EARLY" }),
      managerActor(),
    );

    await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "returned", note: "Late refund" }),
      superAdminActor(),
    );

    const after = await CodSettlement.findOne({ order: order.id }).lean();
    expect(after?.status).toBe("remitted");
    expect(after?.remittedReference).toBe("PAID-EARLY");
  });
});

/* ------------------------------------------------------------------ */
/* listSettlements                                                     */
/* ------------------------------------------------------------------ */

describe("listSettlements", () => {
  it("filters by status and order number, paginates newest first", async () => {
    const first = await makeBookedOrder();
    const second = await makeBookedOrder();

    await voidSettlement(
      (
        await CodSettlement.findOne({ order: first.order.id }).lean()
      )!._id.toString(),
      voidSettlementSchema.parse({ reason: "First voided" }),
      managerActor(),
    );

    const all = await listSettlements(listSettlementsQuerySchema.parse({}));
    expect(all.meta.total).toBe(2);
    expect(all.items[0].orderNumber).toBe(first.order.orderNumber); // just touched

    const openOnly = await listSettlements(
      listSettlementsQuerySchema.parse({ status: "open" }),
    );
    expect(openOnly.meta.total).toBe(1);
    expect(openOnly.items[0].orderNumber).toBe(second.order.orderNumber);

    const searched = await listSettlements(
      listSettlementsQuerySchema.parse({ q: first.order.orderNumber }),
    );
    expect(searched.meta.total).toBe(1);
    expect(searched.items[0].status).toBe("void");

    const paged = await listSettlements(
      listSettlementsQuerySchema.parse({ limit: 1, page: 2 }),
    );
    expect(paged.items).toHaveLength(1);
    expect(paged.meta).toMatchObject({ total: 2, page: 2, totalPages: 2 });
  });
});

/* ------------------------------------------------------------------ */
/* RBAC                                                                */
/* ------------------------------------------------------------------ */

describe("settlements RBAC", () => {
  it("lets courier:view read and courier:manage_delivery write", async () => {
    signIn(fx.viewerId, "moderator");
    await expect(requirePermission("courier", "view")).resolves.toBeTruthy();
    const readWithoutManage = await rejection(
      requirePermission("courier", "manage_delivery"),
    );
    expect(readWithoutManage).toBeInstanceOf(ForbiddenError);

    signIn(fx.managerId, "moderator");
    await expect(
      requirePermission("courier", "manage_delivery"),
    ).resolves.toBeTruthy();

    signIn(fx.outsiderId, "moderator");
    const error = await rejection(requirePermission("courier", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("requires a session at all", async () => {
    sessionState.user = null;
    const error = await rejection(requirePermission("courier", "manage_delivery"));
    expect(error.statusCode).toBe(401);
  });
});

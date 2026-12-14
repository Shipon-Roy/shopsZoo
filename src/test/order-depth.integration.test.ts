import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@/lib/errors/api-error";
import { createOrderSchema, setOrderStatusSchema } from "@/lib/validations/order.schema";
import { createProductSchema, updateProductSchema } from "@/lib/validations/admin.schema";
import { createReviewSchema, updateReviewSchema } from "@/lib/validations/review.schema";
import { listInventoryQuerySchema } from "@/lib/validations/inventory.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { InventoryMovement } from "@/models/InventoryMovement";
import { Notification } from "@/models/Notification";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Review } from "@/models/Review";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import {
  cancelOrder,
  getCustomerOrderByNumber,
  getOrderByNumber,
  placeOrder,
} from "@/services/orders.service";
import { updateOrderStatus } from "@/services/orders-admin.service";
import { adjustStock, listMovements } from "@/services/inventory.service";
import { createProduct, updateProduct } from "@/services/product-admin.service";
import {
  createReview,
  getReviewViewerState,
  recomputeProductRating,
  updateReview,
} from "@/services/reviews.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 14 integration tests: order & inventory depth.
 *
 * Covers the four features this phase added, end to end against a real
 * MongoDB:
 *
 *  - **returned status**: the delivered → returned staff decision —
 *    stock/soldCount restoration, the `restock` ledger row, the
 *    `order_returned` staff fan-out, and `returned` as a terminal state;
 *  - **checkout idempotency**: a repeated key replays the first order
 *    (no double decrement, no second document), and a lost
 *    duplicate-insert race compensates then answers with the winner;
 *  - **inventory ledger**: `sale` rows at placement (option pool only —
 *    the rollup is never logged), opening stock on create, manual /
 *    variant-list `adjustment` rows, restocks on cancel, `adjustStock`
 *    with its below-zero guards and `stock_adjusted` activity, and the
 *    filtered movement list;
 *  - **review editing + invoice access**: ownership/moderation rules for
 *    editing your own review (404/409), approved → pending re-moderation
 *    with rollup rebuild, title semantics, the viewer's `ownReview`,
 *    review eligibility after a return, and the owner-vs-staff getters
 *    behind the print-friendly invoice.
 *
 * Only the collections this suite touches are wiped — never other
 * suites' data.
 */

let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  categoryId: string;
  /** Single-SKU product, stock 10. */
  simpleId: string;
  /** Variant product: Red 10 / Blue 2 (rollup 12). */
  variantId: string;
  variantIds: Record<string, string>;
  /** Customer who owns the orders/reviews under test. */
  buyerId: string;
  /** A different customer — must never read the buyer's rows. */
  otherId: string;
  /** Super Admin (staff actor + `order_returned` recipient). */
  superAdminId: string;
  /** Moderator holding `notifications:view` (second return recipient). */
  staffId: string;
}

let fx: Fixtures;

let customer: AuthContext;
let stranger: AuthContext;
let admin: AuthContext;

let seq = 0;

const address = {
  fullName: "Rahim Uddin",
  phone: "01712-345678",
  addressLine1: "12 Green Road",
  city: "Dhaka",
  district: "Dhaka",
  country: "Bangladesh",
};

/** Awaits a promise that must reject and returns the thrown `ApiError`. */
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

/** Puts `qty` of a product (optionally a variant) into the buyer's cart. */
async function fillCart(
  lines: { product: string; variant?: string; qty: number }[],
  ownerKey = fx.buyerId,
): Promise<void> {
  await Cart.updateOne(
    { ownerKind: "user", ownerKey },
    {
      $set: {
        items: lines.map((line) => ({
          product: line.product,
          variant: line.variant ?? null,
          qty: line.qty,
          addedAt: new Date(),
        })),
      },
      $setOnInsert: { ownerKind: "user", ownerKey },
    },
    { upsert: true },
  );
}

function orderInput(overrides: Record<string, unknown> = {}) {
  return createOrderSchema.parse({
    shippingAddress: address,
    ...overrides,
  });
}

/** Drives a freshly placed (pending) order through to `delivered`. */
async function walkToDelivered(orderId: string): Promise<void> {
  for (const status of ["confirmed", "processing", "shipped", "delivered"] as const) {
    await updateOrderStatus(orderId, setOrderStatusSchema.parse({ status }), admin);
  }
}

/**
 * A delivered order created directly (placement itself is covered
 * above): the cheap fixture the review and invoice tests need.
 */
async function makeDeliveredOrder(
  userId: string,
  productId: string,
  productName = "Ledger Gadget",
): Promise<{ id: string; orderNumber: string }> {
  seq += 1;
  const orderNumber = `SZ-${String(800000 + seq).padStart(6, "0")}`;
  const doc = await Order.create({
    orderNumber,
    user: userId,
    items: [
      {
        product: productId,
        name: productName,
        slug: "ledger-fixture",
        price: 100,
        qty: 1,
      },
    ],
    subtotal: 100,
    shippingFee: 60,
    total: 160,
    paymentMethod: "cod",
    status: "delivered",
    shippingAddress: address,
    statusHistory: [{ status: "delivered", at: new Date(), byName: "Staff" }],
  });
  return { id: doc._id.toString(), orderNumber: doc.orderNumber };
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
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    ActivityLog.deleteMany({}),
    Notification.deleteMany({}),
    InventoryMovement.deleteMany({}),
    Review.deleteMany({}),
  ]);

  await Promise.all([Order.init(), Product.init()]);

  const [customerRole, adminRole, modRole] = await Promise.all([
    Role.create({ key: "customer", name: "Customer" }),
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
  ]);

  const [buyer, other, superAdmin, staff] = await Promise.all([
    User.create({
      name: "Rahim Uddin",
      email: "buyer@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
    User.create({
      name: "Karim Uddin",
      email: "other@shopszoo.test",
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
      name: "Return Watcher",
      email: "staff@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["notifications:view"],
    }),
  ]);

  const category = await Category.create({
    name: "Ledger Goods",
    slug: "ledger-goods",
    sortOrder: 1,
  });

  const simple = await Product.create({
    name: "Ledger Widget",
    slug: "ledger-widget",
    description: "Fixture for the Phase 14 suite",
    category: category._id,
    price: 100,
    stock: 10,
    status: "published",
  });

  const variant = await Product.create({
    name: "Ledger Hoodie",
    slug: "ledger-hoodie",
    description: "Variant fixture for the Phase 14 suite",
    category: category._id,
    price: 500,
    stock: 12,
    status: "published",
    variants: [
      { label: "Red", price: 500, stock: 10, isActive: true },
      { label: "Blue", price: 600, stock: 2, isActive: true },
    ],
  });

  const variantIds: Record<string, string> = {};
  for (const option of variant.variants) {
    variantIds[option.label] = option._id.toString();
  }

  fx = {
    categoryId: category._id.toString(),
    simpleId: simple._id.toString(),
    variantId: variant._id.toString(),
    variantIds,
    buyerId: buyer._id.toString(),
    otherId: other._id.toString(),
    superAdminId: superAdmin._id.toString(),
    staffId: staff._id.toString(),
  };

  customer = {
    id: fx.buyerId,
    name: "Rahim Uddin",
    email: "buyer@shopszoo.test",
    role: "customer",
    permissions: [],
    isBlocked: false,
  };
  stranger = {
    id: fx.otherId,
    name: "Karim Uddin",
    email: "other@shopszoo.test",
    role: "customer",
    permissions: [],
    isBlocked: false,
  };
  admin = {
    id: fx.superAdminId,
    name: "Super Admin",
    email: "admin@shopszoo.test",
    role: "super_admin",
    permissions: [],
    isBlocked: false,
  };
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  await Promise.all([
    Order.deleteMany({}),
    Cart.deleteMany({}),
    ActivityLog.deleteMany({}),
    Notification.deleteMany({}),
    InventoryMovement.deleteMany({}),
    Review.deleteMany({}),
    Product.updateOne(
      { _id: fx.simpleId },
      { $set: { stock: 10, soldCount: 0, status: "published" } },
    ),
    Product.updateOne(
      { _id: fx.variantId },
      {
        $set: {
          stock: 12,
          soldCount: 0,
          status: "published",
          // The whole option list is reset (not just the stocks): an
          // earlier test may have relabelled an option, and an
          // arrayFilter keyed on the old label would silently match
          // nothing — leaving stale state for the next test.
          variants: [
            {
              _id: fx.variantIds["Red"],
              label: "Red",
              price: 500,
              stock: 10,
              isActive: true,
            },
            {
              _id: fx.variantIds["Blue"],
              label: "Blue",
              price: 600,
              stock: 2,
              isActive: true,
            },
          ],
        },
      },
    ),
  ]);
});

/* ------------------------------------------------------------------ */
/* `returned`: the delivered → returned staff decision (Phase 14, §5)  */
/* ------------------------------------------------------------------ */

describe("returned status", () => {
  it("restores stock, appends a restock row, notifies staff and stays terminal", async () => {
    await fillCart([{ product: fx.simpleId, qty: 2 }]);
    const order = await placeOrder(customer, orderInput());

    // Placement: units gone, one `sale` row.
    let product = await Product.findById(fx.simpleId).lean();
    expect(product?.stock).toBe(8);
    expect(product?.soldCount).toBe(2);

    await walkToDelivered(order.id);

    const returned = await updateOrderStatus(
      order.id,
      setOrderStatusSchema.parse({ status: "returned", note: "Damaged in transit" }),
      admin,
    );

    // Stock and soldCount are back — exactly like a cancellation.
    product = await Product.findById(fx.simpleId).lean();
    expect(product?.stock).toBe(10);
    expect(product?.soldCount).toBe(0);

    // One `restock` row tied to this order, with the return's reason.
    const restocks = await InventoryMovement.find({
      product: fx.simpleId,
      type: "restock",
    }).lean();
    expect(restocks).toHaveLength(1);
    expect(restocks[0]).toMatchObject({
      delta: 2,
      stockAfter: 10,
      orderNumber: order.orderNumber,
    });
    expect(restocks[0].reason).toContain("returned");

    // The status history records who did it.
    const last = returned.statusHistory[returned.statusHistory.length - 1];
    expect(last).toMatchObject({ status: "returned", byName: "Super Admin" });

    // Staff fan-out: the Super Admin plus every `notifications:view`
    // holder — exactly the two fixture staff accounts. (Phase 15 also
    // writes the customer their own `order_returned` row; it is
    // asserted in account-notifications.integration.)
    const notes = await Notification.find({
      type: "order_returned",
      recipient: { $in: [fx.superAdminId, fx.staffId] },
    }).lean();
    expect(notes).toHaveLength(2);
    expect(notes.map((note) => note.recipient.toString()).sort()).toEqual(
      [fx.superAdminId, fx.staffId].sort(),
    );
    expect(notes[0].metadata?.["orderNumber"]).toBe(order.orderNumber);
  });

  it("is terminal — delivered/cancelled are rejected from returned", async () => {
    await fillCart([{ product: fx.simpleId, qty: 1 }]);
    const order = await placeOrder(customer, orderInput());
    await walkToDelivered(order.id);
    await updateOrderStatus(order.id, setOrderStatusSchema.parse({ status: "returned" }), admin);

    const back = await rejection(
      updateOrderStatus(order.id, setOrderStatusSchema.parse({ status: "delivered" }), admin),
    );
    expect(back).toBeInstanceOf(BadRequestError);
    expect(back.statusCode).toBe(400);

    const cancel = await rejection(
      updateOrderStatus(order.id, setOrderStatusSchema.parse({ status: "cancelled" }), admin),
    );
    expect(cancel).toBeInstanceOf(BadRequestError);
    expect(cancel.statusCode).toBe(400);

    const fresh = await Order.findById(order.id).lean();
    expect(fresh?.status).toBe("returned");
  });

  it("drops review eligibility — a returned order was never received", async () => {
    const order = await makeDeliveredOrder(fx.buyerId, fx.simpleId);
    const before = await getReviewViewerState(fx.buyerId, fx.simpleId);
    expect(before.canReview).toBe(true);

    await updateOrderStatus(order.id, setOrderStatusSchema.parse({ status: "returned" }), admin);

    const after = await getReviewViewerState(fx.buyerId, fx.simpleId);
    expect(after.canReview).toBe(false);
    expect(after.reviewed).toBe(false);

    const error = await rejection(
      createReview(fx.buyerId, fx.simpleId, createReviewSchema.parse({
        rating: 5,
        body: "Never received this one, sadly.",
      })),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
  });
});

/* ------------------------------------------------------------------ */
/* Checkout idempotency (Phase 14, §18)                                */
/* ------------------------------------------------------------------ */

describe("checkout idempotency", () => {
  it("replays the first order for a repeated key — no second order, no double decrement", async () => {
    const key = "phase14-replay-key-0001";

    await fillCart([{ product: fx.simpleId, qty: 2 }]);
    const first = await placeOrder(customer, orderInput({ idempotencyKey: key }));

    // The first attempt emptied the cart; the replay must resolve
    // before any cart work, so it succeeds with an empty bag.
    const second = await placeOrder(customer, orderInput({ idempotencyKey: key }));
    expect(second.orderNumber).toBe(first.orderNumber);
    expect(second.id).toBe(first.id);

    const orders = await Order.find({ user: fx.buyerId }).lean();
    expect(orders).toHaveLength(1);

    // Decrement happened exactly once.
    const product = await Product.findById(fx.simpleId).lean();
    expect(product?.stock).toBe(8);
    expect(product?.soldCount).toBe(2);

    // …and so did the ledger row.
    const sales = await InventoryMovement.find({ product: fx.simpleId, type: "sale" }).lean();
    expect(sales).toHaveLength(1);
  });

  it("scopes the key to its owner — another customer with the same key places their own order", async () => {
    const key = "phase14-shared-key-0001";

    await fillCart([{ product: fx.simpleId, qty: 1 }]);
    const mine = await placeOrder(customer, orderInput({ idempotencyKey: key }));

    // The stranger's cart holds a different product so the two orders
    // are trivially distinguishable.
    await fillCart([{ product: fx.variantId, variant: fx.variantIds["Blue"], qty: 1 }], fx.otherId);
    const theirs = await placeOrder(stranger, orderInput({ idempotencyKey: key }));

    expect(theirs.orderNumber).not.toBe(mine.orderNumber);
    expect(await Order.countDocuments({ idempotencyKey: key })).toBe(2);

    // Blue had exactly 2 units — the stranger's placement used theirs.
    const variant = await Product.findById(fx.variantId).lean();
    expect(variant?.variants?.find((option) => option.label === "Blue")?.stock).toBe(1);
  });

  it("compensates a lost duplicate-insert race and answers with the winner's order", async () => {
    const key = "phase14-dup-race-key-01";

    // The winner: a real placement that owns the key.
    await fillCart([{ product: fx.simpleId, qty: 2 }]);
    const winner = await placeOrder(customer, orderInput({ idempotencyKey: key }));
    expect(winner.orderNumber).toBeDefined();

    // The loser's attempt: cart refilled, replay lookup misses (the
    // winner commits just after it), the insert then trips the unique
    // index. `create` is stubbed to raise the same E11000 the driver
    // would surface.
    await fillCart([{ product: fx.simpleId, qty: 2 }]);
    const findOneSpy = vi.spyOn(Order, "findOne").mockReturnValueOnce({
      lean: () => Promise.resolve(null),
    } as never);
    const createSpy = vi.spyOn(Order, "create").mockRejectedValueOnce(
      Object.assign(new Error("E11000 duplicate key error"), { code: 11000 }),
    );

    // Restored even when the placement throws — a leaked once-mock
    // would poison every later `Order.create` in this suite.
    let result;
    try {
      result = await placeOrder(customer, orderInput({ idempotencyKey: key }));
    } finally {
      createSpy.mockRestore();
      findOneSpy.mockRestore();
    }

    // The loser answers with the winner's order…
    expect(result.orderNumber).toBe(winner.orderNumber);

    // …having undone its own work: stock back to the winner's value,
    // the refilled cart restored, no second document, no phantom row.
    const product = await Product.findById(fx.simpleId).lean();
    expect(product?.stock).toBe(8);
    expect(product?.soldCount).toBe(2);

    const cart = await Cart.findOne({ ownerKind: "user", ownerKey: fx.buyerId }).lean();
    expect(cart?.items).toHaveLength(1);
    expect(cart?.items[0]?.qty).toBe(2);

    expect(await Order.countDocuments({ idempotencyKey: key })).toBe(1);
    const sales = await InventoryMovement.find({ product: fx.simpleId, type: "sale" }).lean();
    expect(sales).toHaveLength(1);
  });

  it("rejects a malformed key at the schema boundary", async () => {
    await fillCart([{ product: fx.simpleId, qty: 1 }]);
    expect(() => orderInput({ idempotencyKey: "short" })).toThrow();
    expect(() => orderInput({ idempotencyKey: "has spaces in it ok?" })).toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* Inventory ledger (Phase 14, §8)                                     */
/* ------------------------------------------------------------------ */

describe("inventory ledger", () => {
  it("appends one `sale` row per line at placement — pools only, never the rollup", async () => {
    await fillCart([
      { product: fx.simpleId, qty: 2 },
      { product: fx.variantId, variant: fx.variantIds["Red"], qty: 1 },
    ]);
    const order = await placeOrder(customer, orderInput());

    const rows = await InventoryMovement.find({}).lean();
    expect(rows).toHaveLength(2);

    const simpleRow = rows.find((row) => row.product.toString() === fx.simpleId);
    expect(simpleRow).toMatchObject({
      type: "sale",
      delta: -2,
      stockAfter: 8,
      orderNumber: order.orderNumber,
    });
    expect(simpleRow?.variantId).toBeUndefined();
    expect(simpleRow?.reason).toBe(`Order ${order.orderNumber}`);

    // The variant line logs its option pool — and only that: the
    // product-level rollup is derived, logging it would double count.
    const variantRow = rows.find((row) => row.product.toString() === fx.variantId);
    expect(variantRow).toMatchObject({
      type: "sale",
      delta: -1,
      stockAfter: 9,
      variantLabel: "Red",
      orderNumber: order.orderNumber,
    });
    expect(variantRow?.variantId?.toString()).toBe(fx.variantIds["Red"]);

    const variant = await Product.findById(fx.variantId).lean();
    expect(variant?.stock).toBe(11);
    expect(variant?.variants?.find((option) => option.label === "Red")?.stock).toBe(9);
  });

  it("records the opening balance when a product is created", async () => {
    const created = await createProduct(
      createProductSchema.parse({
        name: "Opening Balance Gadget",
        description: "Created through the service so the ledger runs.",
        category: fx.categoryId,
        price: 450,
        stock: 7,
      }),
      admin,
    );

    const rows = await InventoryMovement.find({ product: created.id }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "adjustment",
      delta: 7,
      stockAfter: 7,
      reason: "Opening stock",
    });
    expect(rows[0].actor?.name).toBe("Super Admin");
  });

  it("logs a manual single-SKU stock edit and stays silent on label-only edits", async () => {
    await updateProduct(fx.simpleId, updateProductSchema.parse({ stock: 20 }), admin);

    const rows = await InventoryMovement.find({ product: fx.simpleId }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "adjustment",
      delta: 10,
      stockAfter: 20,
      reason: "Manual stock edit",
    });

    // Relabel an option without moving any stock: the variant list
    // changed, but no pool did — the ledger must say nothing.
    const doc = await Product.findById(fx.variantId).lean();
    const relabelled = (doc?.variants ?? []).map((option) => ({
      id: option._id.toString(),
      label: option.label === "Red" ? "Crimson" : option.label,
      price: option.price,
      stock: option.stock,
      isActive: option.isActive,
    }));
    await updateProduct(
      fx.variantId,
      updateProductSchema.parse({ variants: relabelled }),
      admin,
    );

    const variantRows = await InventoryMovement.find({ product: fx.variantId }).lean();
    expect(variantRows).toHaveLength(0);
  });

  it("logs a per-option diff when the variant list moves stock", async () => {
    const doc = await Product.findById(fx.variantId).lean();
    const edited = (doc?.variants ?? []).map((option) => ({
      id: option._id.toString(),
      label: option.label,
      price: option.price,
      stock: option.label === "Red" ? 7 : option.stock,
      isActive: option.isActive,
    }));
    await updateProduct(fx.variantId, updateProductSchema.parse({ variants: edited }), admin);

    const rows = await InventoryMovement.find({ product: fx.variantId }).lean();
    // One pool moved (Red 10 → 7); the rollup row must not exist.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "adjustment",
      delta: -3,
      stockAfter: 7,
      variantLabel: "Red",
      reason: "Variant list edited",
    });
    expect(rows[0].variantId?.toString()).toBe(fx.variantIds["Red"]);

    const variant = await Product.findById(fx.variantId).lean();
    expect(variant?.stock).toBe(9);
  });

  it("appends a `restock` row when the customer cancels their own order", async () => {
    await fillCart([{ product: fx.simpleId, qty: 3 }]);
    const order = await placeOrder(customer, orderInput());
    await cancelOrder(customer, order.id);

    const product = await Product.findById(fx.simpleId).lean();
    expect(product?.stock).toBe(10);
    expect(product?.soldCount).toBe(0);

    const restocks = await InventoryMovement.find({
      product: fx.simpleId,
      type: "restock",
    }).lean();
    expect(restocks).toHaveLength(1);
    expect(restocks[0]).toMatchObject({ delta: 3, stockAfter: 10, orderNumber: order.orderNumber });
    expect(restocks[0].reason).toContain("cancelled by customer");

    // The sale row from placement stays — the ledger is append-only.
    const sales = await InventoryMovement.find({ product: fx.simpleId, type: "sale" }).lean();
    expect(sales).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* Manual adjustment guard (Phase 14, §8)                              */
/* ------------------------------------------------------------------ */

describe("adjustStock", () => {
  it("moves the pool, appends a row and writes the activity entry", async () => {
    const result = await adjustStock(
      { product: fx.simpleId, delta: 5, reason: "Recount after delivery" },
      admin,
      { ip: "127.0.0.1", userAgent: "vitest" },
    );

    expect(result.stock).toBe(15);
    expect(result.movement).toMatchObject({ type: "adjustment", delta: 5, stockAfter: 15 });

    const product = await Product.findById(fx.simpleId).lean();
    expect(product?.stock).toBe(15);

    const rows = await InventoryMovement.find({ product: fx.simpleId }).lean();
    expect(rows).toHaveLength(1);

    const log = await ActivityLog.findOne({ action: "stock_adjusted" }).lean();
    expect(log).not.toBeNull();
    expect(log?.module).toBe("products");
    expect(log?.description).toContain("+5");
    expect(log?.metadata?.["delta"]).toBe(5);
  });

  it("rejects an adjustment that would take a single-SKU pool below zero (409)", async () => {
    const error = await rejection(
      adjustStock({ product: fx.simpleId, delta: -11, reason: "Bad count" }, admin),
    );
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.statusCode).toBe(409);

    // Nothing moved, nothing was logged.
    const product = await Product.findById(fx.simpleId).lean();
    expect(product?.stock).toBe(10);
    expect(await InventoryMovement.countDocuments({})).toBe(0);
    expect(await ActivityLog.countDocuments({ action: "stock_adjusted" })).toBe(0);
  });

  it("guards the option pool even when the rollup could absorb the delta", async () => {
    // Blue holds 2 while the rollup holds 12: −5 leaves the product
    // positive but the option negative — the option guard must win.
    const error = await rejection(
      adjustStock(
        { product: fx.variantId, variant: fx.variantIds["Blue"], delta: -5, reason: "Bad count" },
        admin,
      ),
    );
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.statusCode).toBe(409);

    const variant = await Product.findById(fx.variantId).lean();
    expect(variant?.stock).toBe(12);
    expect(variant?.variants?.find((option) => option.label === "Blue")?.stock).toBe(2);
    expect(await InventoryMovement.countDocuments({})).toBe(0);
  });

  it("moves both pools together on a valid option adjustment", async () => {
    const result = await adjustStock(
      { product: fx.variantId, variant: fx.variantIds["Blue"], delta: 3, reason: "Found a carton" },
      admin,
    );

    expect(result.stock).toBe(15);
    expect(result.movement).toMatchObject({
      delta: 3,
      stockAfter: 5,
      variantLabel: "Blue",
    });
    expect(result.movement.variantId).toBe(fx.variantIds["Blue"]);

    const variant = await Product.findById(fx.variantId).lean();
    expect(variant?.stock).toBe(15);
    expect(variant?.variants?.find((option) => option.label === "Blue")?.stock).toBe(5);
  });

  it("404s an unknown product and 400s an unknown option", async () => {
    const missing = await rejection(
      adjustStock({ product: new mongoose.Types.ObjectId().toString(), delta: 1, reason: "x" }, admin),
    );
    expect(missing).toBeInstanceOf(NotFoundError);
    expect(missing.statusCode).toBe(404);

    const badOption = await rejection(
      adjustStock(
        { product: fx.variantId, variant: new mongoose.Types.ObjectId().toString(), delta: 1, reason: "x" },
        admin,
      ),
    );
    expect(badOption.statusCode).toBe(400);
  });
});

describe("listMovements", () => {
  it("filters by product and type, newest first, with hydrated names", async () => {
    await fillCart([{ product: fx.simpleId, qty: 2 }]);
    await placeOrder(customer, orderInput());
    await adjustStock({ product: fx.simpleId, delta: 4, reason: "Recount" }, admin);
    await adjustStock(
      { product: fx.variantId, variant: fx.variantIds["Blue"], delta: 1, reason: "Recount" },
      admin,
    );

    const sales = await listMovements(
      listInventoryQuerySchema.parse({ product: fx.simpleId, type: "sale" }),
    );
    expect(sales.items).toHaveLength(1);
    expect(sales.items[0]).toMatchObject({ type: "sale", delta: -2 });
    expect(sales.items[0].product.name).toBe("Ledger Widget");
    expect(sales.meta.total).toBe(1);

    const adjustments = await listMovements(
      listInventoryQuerySchema.parse({ type: "adjustment" }),
    );
    expect(adjustments.meta.total).toBe(2);

    const everything = await listMovements(listInventoryQuerySchema.parse({}));
    expect(everything.meta.total).toBe(3);
    // Newest first: the two adjustments were appended after the sale.
    expect(everything.items.map((item) => item.type)).toEqual([
      "adjustment",
      "adjustment",
      "sale",
    ]);

    const wrongProduct = await listMovements(
      listInventoryQuerySchema.parse({ product: fx.variantId, type: "sale" }),
    );
    expect(wrongProduct.items).toHaveLength(0);
    expect(wrongProduct.meta.total).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Review editing (Phase 14, §11)                                      */
/* ------------------------------------------------------------------ */

describe("updateReview", () => {
  /** A pending review written by the buyer on a delivered purchase. */
  async function makeReview(overrides: Record<string, unknown> = {}) {
    await makeDeliveredOrder(fx.buyerId, fx.simpleId);
    return createReview(
      fx.buyerId,
      fx.simpleId,
      createReviewSchema.parse({
        rating: 4,
        title: "Solid build",
        body: "Exactly as described and arrived on time.",
        ...overrides,
      }),
    );
  }

  it("lets the author edit rating, body and title while pending", async () => {
    const review = await makeReview();

    const updated = await updateReview(
      fx.buyerId,
      review.id,
      updateReviewSchema.parse({
        rating: 5,
        title: "Better than expected",
        body: "A week in and it still feels brand new, honestly.",
      }),
    );

    expect(updated).toMatchObject({
      id: review.id,
      rating: 5,
      title: "Better than expected",
      body: "A week in and it still feels brand new, honestly.",
      status: "pending",
    });
  });

  it("404s for anyone but the author", async () => {
    const review = await makeReview();

    const error = await rejection(
      updateReview(
        fx.otherId,
        review.id,
        updateReviewSchema.parse({ rating: 1, body: "Not my review to touch at all." }),
      ),
    );
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);

    // The original is untouched.
    const fresh = await Review.findById(review.id).lean();
    expect(fresh?.rating).toBe(4);
    expect(fresh?.body).toBe("Exactly as described and arrived on time.");
  });

  it("409s once a moderator rejected the review — the decision stands", async () => {
    const review = await makeReview();
    await Review.updateOne({ _id: review.id }, { $set: { status: "rejected" } });

    const error = await rejection(
      updateReview(
        fx.buyerId,
        review.id,
        updateReviewSchema.parse({ rating: 5, body: "Trying to sneak past moderation now." }),
      ),
    );
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.statusCode).toBe(409);
  });

  it("an edit of an approved review re-moderates it and rebuilds the rollup", async () => {
    const review = await makeReview();
    await Review.updateOne({ _id: review.id }, { $set: { status: "approved" } });
    await recomputeProductRating(fx.simpleId);

    let product = await Product.findById(fx.simpleId).lean();
    expect(product?.rating).toMatchObject({ average: 4, count: 1 });

    const updated = await updateReview(
      fx.buyerId,
      review.id,
      updateReviewSchema.parse({ rating: 2, body: "Changed my mind — it scratched within a week." }),
    );
    expect(updated.status).toBe("pending");

    // Out of the public set → the denormalised rollup follows.
    product = await Product.findById(fx.simpleId).lean();
    expect(product?.rating).toMatchObject({ average: 0, count: 0 });

    // Staff learns the edit needs another look.
    const notes = await Notification.find({ type: "review_pending" }).lean();
    expect(notes.length).toBeGreaterThanOrEqual(1);
    expect(notes.some((note) => note.metadata?.["reviewId"] === review.id)).toBe(true);
  });

  it("an absent title keeps the stored one; an empty string clears it", async () => {
    const review = await makeReview();

    // No `title` key → the stored title survives.
    const kept = await updateReview(
      fx.buyerId,
      review.id,
      updateReviewSchema.parse({ rating: 5, body: "Second thought: still good, bumped to five." }),
    );
    expect(kept.title).toBe("Solid build");
    expect(kept.rating).toBe(5);

    // `""` is an explicit clear (the convention used across the app).
    const cleared = await updateReview(
      fx.buyerId,
      review.id,
      updateReviewSchema.parse({ rating: 5, title: "", body: "Second thought: still good, bumped to five." }),
    );
    expect(cleared.title).toBeUndefined();

    const fresh = await Review.findById(review.id).lean();
    expect(fresh?.title).toBe("");
  });

  it("hands the author their own content in the viewer state", async () => {
    const review = await makeReview();

    const state = await getReviewViewerState(fx.buyerId, fx.simpleId);
    expect(state.canReview).toBe(false);
    expect(state.reviewed).toBe(true);
    expect(state.existingStatus).toBe("pending");
    expect(state.ownReview).toMatchObject({
      id: review.id,
      rating: 4,
      title: "Solid build",
      body: "Exactly as described and arrived on time.",
      status: "pending",
    });

    // A different buyer sees no `ownReview` of their own.
    await makeDeliveredOrder(fx.otherId, fx.simpleId);
    const otherState = await getReviewViewerState(fx.otherId, fx.simpleId);
    expect(otherState.canReview).toBe(true);
    expect(otherState.ownReview).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* Invoice access (Phase 14, §10)                                      */
/* ------------------------------------------------------------------ */

describe("invoice order access", () => {
  it("the owning customer reads their order by number", async () => {
    const order = await makeDeliveredOrder(fx.buyerId, fx.simpleId);

    const detail = await getCustomerOrderByNumber(fx.buyerId, order.orderNumber);
    expect(detail.orderNumber).toBe(order.orderNumber);
    expect(detail.items).toHaveLength(1);
    expect(detail.items[0].product).toBe(fx.simpleId);
  });

  it("any other customer gets a 404 for someone else's number", async () => {
    const order = await makeDeliveredOrder(fx.buyerId, fx.simpleId);

    const error = await rejection(getCustomerOrderByNumber(fx.otherId, order.orderNumber));
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);
  });

  it("staff reads any order by number (the orders:view fallback)", async () => {
    const order = await makeDeliveredOrder(fx.buyerId, fx.simpleId);

    const detail = await getOrderByNumber(order.orderNumber);
    expect(detail.orderNumber).toBe(order.orderNumber);
    expect(detail.shippingAddress.fullName).toBe("Rahim Uddin");

    // Case-insensitive, like the customer getter.
    const lower = await getOrderByNumber(order.orderNumber.toLowerCase());
    expect(lower.orderNumber).toBe(order.orderNumber);
  });

  it("an unknown number 404s from both getters", async () => {
    const missing = await rejection(getOrderByNumber("SZ-999999"));
    expect(missing).toBeInstanceOf(NotFoundError);
    expect(missing.statusCode).toBe(404);

    const missingForCustomer = await rejection(
      getCustomerOrderByNumber(fx.buyerId, "SZ-999999"),
    );
    expect(missingForCustomer.statusCode).toBe(404);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { SHIPPING, STORE_SETTINGS_DEFAULTS } from "@/config/constants";
import { connectDB } from "@/lib/db";
import { ApiError } from "@/lib/errors/api-error";
import type { AuthContext } from "@/lib/auth/guards";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Counter } from "@/models/Counter";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { StoreSetting } from "@/models/StoreSetting";
import { User } from "@/models/User";
import { createOrderSchema } from "@/lib/validations/order.schema";
import {
  cancelOrder,
  getCustomerOrder,
  getCustomerOrderByNumber,
  listCustomerOrders,
  placeOrder,
} from "@/services/orders.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Phase 5 integration tests: order placement, history and cancellation
 * against a real MongoDB.
 *
 * The critical contracts under test:
 * - totals are computed server-side (a body carrying numbers is ignored);
 * - stock is decremented exactly once per unit and rolled back when a
 *   later line fails (no oversell, no phantom decrement);
 * - order numbers come from the Counter with no gaps in sequence;
 * - customers only ever see their own orders (404 otherwise);
 * - a customer may cancel only a `pending` order, and cancelling
 *   restocks without letting `soldCount` go negative.
 *
 * Cart/wishlist rows are wiped per test; the catalogue fixtures are
 * rebuilt as needed (placement mutates stock by design).
 */

const sessionState = vi.hoisted(() => ({
  user: null as { id: string; email: string; name: string; role: string; isBlocked: boolean } | null,
}));

vi.mock("@/lib/auth/session", () => ({
  getSessionUser: vi.fn(async () => sessionState.user),
}));

let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  categoryId: string;
  userId: string;
  otherUserId: string;
}

let fx: Fixtures;

let seq = 0;

const actor: AuthContext = {
  id: "",
  name: "Order Tester",
  email: "orders@shopszoo.test",
  role: "customer",
  permissions: [],
  isBlocked: false,
};

const otherActor: AuthContext = {
  ...actor,
  id: "",
  name: "Other Shopper",
  email: "other-orders@shopszoo.test",
};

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

/** Creates a fresh published product (placement consumes its stock). */
async function makeProduct(overrides: Record<string, unknown> = {}) {
  seq += 1;
  const doc = await Product.create({
    name: `Order Gadget ${seq}`,
    slug: `order-gadget-${seq}`,
    description: "Fixture for the order suite",
    category: fx.categoryId,
    price: 100,
    stock: 10,
    status: "published",
    ...overrides,
  });
  return doc._id.toString();
}

/** Puts `qty` of a product into the user's cart via the real service shape. */
async function fillCart(
  lines: { product: string; qty: number }[],
  ownerKey = actor.id,
): Promise<void> {
  await Cart.updateOne(
    { ownerKind: "user", ownerKey },
    {
      $set: {
        items: lines.map((line) => ({
          product: line.product,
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
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Counter.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
  ]);

  await Promise.all([Cart.init(), Order.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const role = await Role.create({ key: "customer", name: "Customer" });
  const [user, otherUser] = await Promise.all([
    User.create({
      name: "Order Tester",
      email: "orders@shopszoo.test",
      password: "x".repeat(60),
      role: role._id,
    }),
    User.create({
      name: "Other Shopper",
      email: "other-orders@shopszoo.test",
      password: "x".repeat(60),
      role: role._id,
    }),
  ]);

  fx = {
    categoryId: category._id.toString(),
    userId: user._id.toString(),
    otherUserId: otherUser._id.toString(),
  };
  actor.id = fx.userId;
  otherActor.id = fx.otherUserId;
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  sessionState.user = null;
  await Promise.all([Cart.deleteMany({}), Order.deleteMany({})]);
});

/* ------------------------------------------------------------------ */
/* Placement                                                           */
/* ------------------------------------------------------------------ */

describe("placeOrder", () => {
  it("places an order with server-computed totals and snapshots", async () => {
    const productId = await makeProduct({ price: 250, stock: 5 });
    await fillCart([{ product: productId, qty: 2 }]);

    const order = await placeOrder(actor, orderInput({ note: "Leave at the gate" }));

    expect(order.orderNumber).toMatch(/^SZ-\d{6}$/);
    expect(order.status).toBe("pending");
    expect(order.paymentMethod).toBe("cod");
    // 2 × 250 + flat shipping — computed here, not read from the body.
    expect(order.subtotal).toBe(500);
    expect(order.shippingFee).toBe(SHIPPING.FEE);
    expect(order.total).toBe(500 + SHIPPING.FEE);
    expect(order.note).toBe("Leave at the gate");

    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({
      product: productId,
      name: `Order Gadget ${seq}`,
      price: 250,
      qty: 2,
      image: null,
    });

    // Snapshots: the price is copied, not linked.
    await Product.updateOne({ _id: productId }, { $set: { price: 999 } });
    const reread = await getCustomerOrder(actor.id, order.id);
    expect(reread.items[0].price).toBe(250);

    // Status history starts with the placement entry.
    expect(order.statusHistory[0]).toMatchObject({
      status: "pending",
      byName: "Order Tester",
    });
  });

  it("ignores money-shaped keys in the request body", async () => {
    const productId = await makeProduct({ price: 100 });
    await fillCart([{ product: productId, qty: 1 }]);

    const body = orderInput({ subtotal: 1, total: 1, shippingFee: 0, items: [] });
    const order = await placeOrder(actor, body);

    expect(order.subtotal).toBe(100);
    expect(order.total).toBe(100 + SHIPPING.FEE);
  });

  it("waives shipping over the free-shipping threshold", async () => {
    const productId = await makeProduct({ price: 6000 });
    await fillCart([{ product: productId, qty: 1 }]);

    const order = await placeOrder(actor, orderInput());
    expect(order.subtotal).toBe(6000);
    expect(order.shippingFee).toBe(0);
    expect(order.total).toBe(6000);
  });

  it("uses the saved shipping rule and order prefix from store settings", async () => {
    await StoreSetting.create({
      key: "store",
      ...STORE_SETTINGS_DEFAULTS,
      shippingFee: 150,
      freeShippingThreshold: 2000,
      orderPrefix: "ZOO",
    });

    try {
      const productId = await makeProduct({ price: 300 });
      await fillCart([{ product: productId, qty: 2 }]);

      const order = await placeOrder(actor, orderInput());
      expect(order.orderNumber).toMatch(/^ZOO-\d{6}$/);
      expect(order.subtotal).toBe(600);
      expect(order.shippingFee).toBe(150);
      expect(order.total).toBe(750);
    } finally {
      await StoreSetting.deleteMany({});
    }
  });

  it("blocks new orders while ordering is paused and uses the saved message", async () => {
    await StoreSetting.create({
      key: "store",
      ...STORE_SETTINGS_DEFAULTS,
      ordersPaused: true,
      ordersPausedMessage: "Back after Eid.",
    });

    try {
      const productId = await makeProduct({ stock: 5 });
      await fillCart([{ product: productId, qty: 2 }]);

      const error = await rejection(placeOrder(actor, orderInput()));
      expect(error.statusCode).toBe(400);
      expect(error.message).toBe("Back after Eid.");

      // Nothing was written or reserved: no order, stock untouched, cart intact.
      expect(await Order.countDocuments()).toBe(0);
      const product = await Product.findById(productId).lean();
      expect(product?.stock).toBe(5);
      const cart = await Cart.findOne({
        ownerKind: "user",
        ownerKey: actor.id,
      }).lean();
      expect(cart?.items).toHaveLength(1);
    } finally {
      await StoreSetting.deleteMany({});
    }
  });

  it("uses the default pause message when no custom message is saved", async () => {
    await StoreSetting.create({
      key: "store",
      ...STORE_SETTINGS_DEFAULTS,
      ordersPaused: true,
      ordersPausedMessage: "",
    });

    try {
      const productId = await makeProduct({ stock: 5 });
      await fillCart([{ product: productId, qty: 1 }]);

      const error = await rejection(placeOrder(actor, orderInput()));
      expect(error.statusCode).toBe(400);
      expect(error.message).toContain("not accepting new orders");
    } finally {
      await StoreSetting.deleteMany({});
    }
  });

  it("decrements stock and bumps soldCount exactly once", async () => {
    const productId = await makeProduct({ stock: 7 });
    await fillCart([{ product: productId, qty: 3 }]);

    await placeOrder(actor, orderInput());

    const product = await Product.findById(productId).lean();
    expect(product?.stock).toBe(4);
    expect(product?.soldCount).toBe(3);
  });

  it("clears the cart only after a successful placement", async () => {
    const productId = await makeProduct();
    await fillCart([{ product: productId, qty: 1 }]);

    await placeOrder(actor, orderInput());

    const cart = await Cart.findOne({ ownerKind: "user", ownerKey: actor.id }).lean();
    expect(cart?.items).toHaveLength(0);
  });

  it("allocates sequential, gap-free order numbers", async () => {
    const first = await makeProduct();
    await fillCart([{ product: first, qty: 1 }]);
    const orderA = await placeOrder(actor, orderInput());

    const second = await makeProduct();
    await fillCart([{ product: second, qty: 1 }]);
    const orderB = await placeOrder(actor, orderInput());

    const a = Number(orderA.orderNumber.slice(3));
    const b = Number(orderB.orderNumber.slice(3));
    expect(b).toBe(a + 1);
  });

  it("rejects an empty cart (400)", async () => {
    const error = await rejection(placeOrder(actor, orderInput()));
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("cart is empty");
  });

  it("rejects a cart whose products are all unavailable (400)", async () => {
    const draftId = await makeProduct({ status: "draft" });
    await fillCart([{ product: draftId, qty: 1 }]);

    const error = await rejection(placeOrder(actor, orderInput()));
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("None of the items in your cart are available");
  });

  it("rejects when stock cannot cover a line (409) and decrements nothing", async () => {
    const okProduct = await makeProduct({ stock: 10 });
    const shortProduct = await makeProduct({ stock: 1 });
    await fillCart([
      { product: okProduct, qty: 4 },
      { product: shortProduct, qty: 2 },
    ]);

    const error = await rejection(placeOrder(actor, orderInput()));
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("Not enough stock");

    // The first line was already decremented when the second failed —
    // compensation must have put it back.
    const restored = await Product.findById(okProduct).lean();
    expect(restored?.stock).toBe(10);
    expect(restored?.soldCount).toBe(0);

    // No order document, cart untouched.
    expect(await Order.countDocuments()).toBe(0);
    const cart = await Cart.findOne({ ownerKind: "user", ownerKey: actor.id }).lean();
    expect(cart?.items).toHaveLength(2);
  });

  it("keeps unavailable lines out: drafts never bill", async () => {
    const live = await makeProduct({ price: 100 });
    const draft = await makeProduct({ price: 500, status: "draft" });
    await fillCart([
      { product: live, qty: 1 },
      { product: draft, qty: 1 },
    ]);

    const order = await placeOrder(actor, orderInput());
    expect(order.items).toHaveLength(1);
    expect(order.subtotal).toBe(100);
    // The draft's stock was never touched.
    const draftDoc = await Product.findById(draft).lean();
    expect(draftDoc?.stock).toBe(10);
  });

  it("concurrent placements cannot oversell the last units", async () => {
    const productId = await makeProduct({ stock: 2 });

    // Four checkouts (qty 2 each) race for 2 units — at most one wins.
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) => {
        const owner = i % 2 === 0 ? actor.id : otherActor.id;
        return fillCart([{ product: productId, qty: 2 }], owner).then(() =>
          placeOrder(i % 2 === 0 ? actor : otherActor, orderInput()),
        );
      }),
    );

    const product = await Product.findById(productId).lean();
    const orders = await Order.countDocuments();

    // Exactly the winning placements consumed stock — never more.
    expect(orders).toBeLessThanOrEqual(1);
    expect(product!.stock).toBe(2 - 2 * orders);
    expect(product!.soldCount).toBe(2 * orders);
    // No oversell and no phantom decrement: units always reconcile.
    expect(product!.stock + product!.soldCount).toBe(2);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(orders);
  });
});

/* ------------------------------------------------------------------ */
/* History + detail                                                    */
/* ------------------------------------------------------------------ */

describe("order history", () => {
  it("lists only the caller's orders, newest first, with meta", async () => {
    const p1 = await makeProduct();
    await fillCart([{ product: p1, qty: 1 }]);
    const first = await placeOrder(actor, orderInput());

    const p2 = await makeProduct();
    await fillCart([{ product: p2, qty: 1 }]);
    const second = await placeOrder(actor, orderInput());

    // Someone else's order must never appear in this list.
    const p3 = await makeProduct();
    await fillCart([{ product: p3, qty: 1 }], otherActor.id);
    await placeOrder(otherActor, orderInput());

    const { items, meta } = await listCustomerOrders(actor.id, { page: 1, limit: 12 });
    expect(meta.total).toBe(2);
    expect(items.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(items[0].itemCount).toBe(1);
  });

  it("returns 404 for another customer's order (no existence leak)", async () => {
    const productId = await makeProduct();
    await fillCart([{ product: productId, qty: 1 }], otherActor.id);
    const theirs = await placeOrder(otherActor, orderInput());

    const error = await rejection(getCustomerOrder(actor.id, theirs.id));
    expect(error.statusCode).toBe(404);

    const byNumber = await rejection(
      getCustomerOrderByNumber(actor.id, theirs.orderNumber),
    );
    expect(byNumber.statusCode).toBe(404);
  });

  it("finds an order by its human-readable number", async () => {
    const productId = await makeProduct();
    await fillCart([{ product: productId, qty: 1 }]);
    const placed = await placeOrder(actor, orderInput());

    const found = await getCustomerOrderByNumber(actor.id, placed.orderNumber);
    expect(found.id).toBe(placed.id);

    const wrongCase = await getCustomerOrderByNumber(
      actor.id,
      placed.orderNumber.toLowerCase(),
    );
    expect(wrongCase.id).toBe(placed.id);
  });
});

/* ------------------------------------------------------------------ */
/* Cancellation                                                        */
/* ------------------------------------------------------------------ */

describe("cancelOrder", () => {
  async function placedOrder(productId: string, qty = 1) {
    await fillCart([{ product: productId, qty }]);
    return placeOrder(actor, orderInput());
  }

  it("cancels a pending order and restocks", async () => {
    const productId = await makeProduct({ stock: 5 });
    const order = await placedOrder(productId, 2);

    const after = await cancelOrder(actor, order.id);
    expect(after.status).toBe("cancelled");
    expect(after.statusHistory.at(-1)).toMatchObject({
      status: "cancelled",
      note: "Cancelled by customer",
      byName: "Order Tester",
    });

    const product = await Product.findById(productId).lean();
    expect(product?.stock).toBe(5); // 5 - 2 + 2
    expect(product?.soldCount).toBe(0);
  });

  it("refuses to cancel twice (409) — no double restock", async () => {
    const productId = await makeProduct({ stock: 5 });
    const order = await placedOrder(productId, 2);

    await cancelOrder(actor, order.id);
    const error = await rejection(cancelOrder(actor, order.id));
    expect(error.statusCode).toBe(409);

    const product = await Product.findById(productId).lean();
    expect(product?.stock).toBe(5); // restocked exactly once
  });

  it("refuses cancellation once the order leaves pending (409)", async () => {
    const productId = await makeProduct({ stock: 5 });
    const order = await placedOrder(productId, 1);

    await Order.updateOne({ _id: order.id }, { $set: { status: "confirmed" } });

    const error = await rejection(cancelOrder(actor, order.id));
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("Only pending orders");

    const product = await Product.findById(productId).lean();
    expect(product?.stock).toBe(4); // untouched
  });

  it("never lets soldCount go negative on cancel", async () => {
    const productId = await makeProduct({ stock: 5 });
    const order = await placedOrder(productId, 3);

    // Simulate a manual soldCount correction that ate the increment.
    await Product.updateOne({ _id: productId }, { $set: { soldCount: 1 } });

    await cancelOrder(actor, order.id);

    const product = await Product.findById(productId).lean();
    expect(product?.stock).toBe(5);
    expect(product!.soldCount).toBeGreaterThanOrEqual(0);
    expect(product?.soldCount).toBe(0); // max(0, 1 - 3)
  });

  it("404s when the order belongs to someone else", async () => {
    const productId = await makeProduct();
    await fillCart([{ product: productId, qty: 1 }], otherActor.id);
    const theirs = await placeOrder(otherActor, orderInput());

    const error = await rejection(cancelOrder(actor, theirs.id));
    expect(error.statusCode).toBe(404);

    // Their order is still pending.
    const still = await Order.findById(theirs.id).lean();
    expect(still?.status).toBe("pending");
  });

  it("records the cancellation in the audit trail", async () => {
    const productId = await makeProduct();
    const order = await placedOrder(productId, 1);
    await cancelOrder(actor, order.id);

    const { ActivityLog } = await import("@/models/ActivityLog");
    const log = await ActivityLog.findOne({
      module: "orders",
      action: "status_changed",
      targetId: order.id,
    });
    expect(log).not.toBeNull();
    expect(log?.description).toContain(order.orderNumber);
    expect(log?.metadata?.["to"]).toBe("cancelled");
  });
});

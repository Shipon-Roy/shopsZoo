import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError } from "@/lib/errors/api-error";
import type { AuthContext } from "@/lib/auth/guards";
import { applyCoupon, computeDiscount, computeTotals } from "@/lib/orders/pricing";
import { createOrderSchema } from "@/lib/validations/order.schema";
import { parseCouponsQuery } from "@/lib/validations/coupon.schema";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Counter } from "@/models/Counter";
import { Coupon } from "@/models/Coupon";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import {
  createCoupon,
  deleteCoupon,
  listCouponsAdmin,
  releaseCoupon,
  reserveCoupon,
  updateCoupon,
  validateCouponForOrder,
} from "@/services/coupons.service";
import { placeOrder } from "@/services/orders.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Phase 11 integration tests: coupons against a real MongoDB.
 *
 * Three layers, all through the real code paths:
 *
 * 1. **pure pricing** — `computeDiscount` / `applyCoupon` math (fixed,
 *    percentage, cap, clamp-to-subtotal);
 * 2. **rules** — every rejection in `validateCouponForOrder` (unknown,
 *    inactive, window, minimum, global quota, per-customer quota) plus
 *    the race-safe `reserveCoupon` / `releaseCoupon` pair;
 * 3. **placement** — `placeOrder` with a coupon: the bill carries the
 *    discount, the order snapshots the code, the quota increments, and
 *    a second redemption by the same customer is refused.
 *
 * Vitest runs files sequentially (vitest.config.mts) because these
 * suites share one test database when `TEST_MONGODB_URI` is set.
 */

let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  categoryId: string;
  /** Customer who places the couponed orders. */
  userId: string;
  /** A second customer — used for the per-customer quota split. */
  otherUserId: string;
}

let fx: Fixtures;

let seq = 0;

const actor: AuthContext = {
  id: "",
  name: "Coupon Tester",
  email: "coupons@shopszoo.test",
  role: "customer",
  permissions: [],
  isBlocked: false,
};

const otherActor: AuthContext = {
  ...actor,
  id: "",
  name: "Other Shopper",
  email: "other-coupons@shopszoo.test",
};

/** Admin-shaped actor for the CRUD calls (activity log target). */
const adminActor: AuthContext = {
  ...actor,
  id: "",
  name: "Coupon Admin",
  email: "coupon-admin@shopszoo.test",
  role: "super_admin",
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
    name: `Coupon Gadget ${seq}`,
    slug: `coupon-gadget-${seq}`,
    description: "Fixture for the coupon suite",
    category: fx.categoryId,
    price: 100,
    stock: 10,
    status: "published",
    ...overrides,
  });
  return doc._id.toString();
}

/** Puts `qty` of a product into a user's cart (mirrors the orders suite). */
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

/** Builds a coupon through the real write path. */
async function makeCoupon(overrides: Record<string, unknown> = {}) {
  seq += 1;
  return createCoupon(
    {
      code: `CODE${seq}`,
      discountType: "fixed",
      discountValue: 50,
      minOrderAmount: 0,
      perCustomerLimit: 1,
      isActive: true,
      ...overrides,
    } as Parameters<typeof createCoupon>[0],
    adminActor,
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
    Coupon.deleteMany({}),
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
  const [user, otherUser, admin] = await Promise.all([
    User.create({
      name: "Coupon Tester",
      email: "coupons@shopszoo.test",
      password: "x".repeat(60),
      role: role._id,
    }),
    User.create({
      name: "Other Shopper",
      email: "other-coupons@shopszoo.test",
      password: "x".repeat(60),
      role: role._id,
    }),
    User.create({
      name: "Coupon Admin",
      email: "coupon-admin@shopszoo.test",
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
  adminActor.id = admin._id.toString();
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  await Promise.all([
    Cart.deleteMany({}),
    Coupon.deleteMany({}),
    Order.deleteMany({}),
  ]);
});

/* ------------------------------------------------------------------ */
/* Pure pricing                                                        */
/* ------------------------------------------------------------------ */

describe("coupon pricing (pure)", () => {
  it("computes a fixed discount and never exceeds the subtotal", () => {
    expect(computeDiscount(200, { discountType: "fixed", discountValue: 50 })).toBe(50);
    expect(computeDiscount(30, { discountType: "fixed", discountValue: 50 })).toBe(30);
    expect(computeDiscount(0, { discountType: "fixed", discountValue: 50 })).toBe(0);
  });

  it("computes a percentage discount, rounded to 2dp", () => {
    expect(computeDiscount(300, { discountType: "percentage", discountValue: 10 })).toBe(30);
    // 10% of 33.33 = 3.333 → 3.33
    expect(computeDiscount(33.33, { discountType: "percentage", discountValue: 10 })).toBe(3.33);
  });

  it("honours the percentage cap", () => {
    expect(
      computeDiscount(1000, {
        discountType: "percentage",
        discountValue: 50,
        maxDiscount: 100,
      }),
    ).toBe(100);
  });

  it("applyCoupon clamps to the subtotal and keeps shipping intact", () => {
    const totals = computeTotals([{ price: 100, qty: 1 }]);
    // A discount bigger than the bill zeroes the subtotal, never below.
    const billed = applyCoupon(totals, 500);
    expect(billed.discount).toBe(totals.subtotal);
    expect(billed.total).toBe(totals.shippingFee);
    // Free shipping was decided pre-discount and stays free.
    const big = computeTotals([{ price: 5000, qty: 1 }]);
    const bigBilled = applyCoupon(big, 100);
    expect(bigBilled.total).toBe(4900);
    expect(big.shippingFee).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Admin CRUD                                                          */
/* ------------------------------------------------------------------ */

describe("coupon admin CRUD", () => {
  it("creates a coupon and normalises the code to uppercase", async () => {
    const coupon = await makeCoupon({ code: "save10" });
    expect(coupon.code).toBe("SAVE10");
    expect(coupon.status).toBe("active");
    expect(coupon.usedCount).toBe(0);
  });

  it("rejects a duplicate code with 409", async () => {
    await makeCoupon({ code: "DUPE" });
    const error = await rejection(makeCoupon({ code: "DUPE" }));
    expect(error.statusCode).toBe(409);
  });

  it("updates fields, clears nullable ones and never exposes usedCount", async () => {
    const coupon = await makeCoupon({
      code: "EDITME",
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const updated = await updateCoupon(coupon.id, {
      discountValue: 25,
      expiresAt: null,
      isActive: false,
    } as Parameters<typeof updateCoupon>[1], adminActor);

    expect(updated.discountValue).toBe(25);
    expect(updated.expiresAt).toBeUndefined();
    expect(updated.isActive).toBe(false);
    expect(updated.status).toBe("inactive");
    expect(updated.usedCount).toBe(0);
  });

  it("deletes a coupon", async () => {
    const coupon = await makeCoupon({ code: "GONER" });
    const result = await deleteCoupon(coupon.id, adminActor);
    expect(result.code).toBe("GONER");
    expect(await getCouponOrNull(coupon.id)).toBeNull();
  });

  it("filters the admin list by status and searches by code", async () => {
    await makeCoupon({ code: "LIVEONE" });
    await makeCoupon({
      code: "DEADONE",
      expiresAt: new Date(Date.now() - 1000),
    });
    await makeCoupon({ code: "OFFONE", isActive: false });

    const active = await listCouponsAdmin(
      parseCouponsQuery({ status: "active" }),
    );
    expect(active.items.map((c) => c.code)).toContain("LIVEONE");
    expect(active.items.map((c) => c.code)).not.toContain("DEADONE");
    expect(active.items.map((c) => c.code)).not.toContain("OFFONE");

    const expired = await listCouponsAdmin(
      parseCouponsQuery({ status: "expired" }),
    );
    expect(expired.items.map((c) => c.code)).toEqual(["DEADONE"]);

    const inactive = await listCouponsAdmin(
      parseCouponsQuery({ status: "inactive" }),
    );
    expect(inactive.items.map((c) => c.code)).toEqual(["OFFONE"]);

    const searched = await listCouponsAdmin(parseCouponsQuery({ q: "live" }));
    expect(searched.items.map((c) => c.code)).toEqual(["LIVEONE"]);
  });

  it("parses the list query leniently (page never 500s)", () => {
    const query = parseCouponsQuery({ status: "nonsense", page: "-3" });
    expect(query.status).toBe("all");
    expect(query.page).toBe(1);
  });
});

async function getCouponOrNull(id: string) {
  return Coupon.findById(id).lean();
}

/* ------------------------------------------------------------------ */
/* Validation rules                                                    */
/* ------------------------------------------------------------------ */

describe("validateCouponForOrder rules", () => {
  it("accepts a valid fixed coupon and returns the discount", async () => {
    const coupon = await makeCoupon({ discountValue: 50 });
    const result = await validateCouponForOrder(coupon.code, actor.id, 200);
    expect(result.discountAmount).toBe(50);
    expect(result.coupon.code).toBe(coupon.code);
  });

  it("rejects an unknown code", async () => {
    const error = await rejection(
      validateCouponForOrder("NOPE", actor.id, 200),
    );
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("Invalid coupon code");
  });

  it("rejects a disabled coupon", async () => {
    const coupon = await makeCoupon({ isActive: false });
    const error = await rejection(
      validateCouponForOrder(coupon.code, actor.id, 200),
    );
    expect(error.message).toContain("no longer active");
  });

  it("rejects a coupon outside its window", async () => {
    const future = await makeCoupon({
      startsAt: new Date(Date.now() + 86_400_000),
    });
    const early = await rejection(
      validateCouponForOrder(future.code, actor.id, 200),
    );
    expect(early.message).toContain("not active yet");

    const past = await makeCoupon({
      expiresAt: new Date(Date.now() - 1000),
    });
    const late = await rejection(
      validateCouponForOrder(past.code, actor.id, 200),
    );
    expect(late.message).toContain("expired");
  });

  it("rejects an order below the minimum", async () => {
    const coupon = await makeCoupon({ minOrderAmount: 500 });
    const error = await rejection(
      validateCouponForOrder(coupon.code, actor.id, 200),
    );
    expect(error.message).toContain("minimum order of ৳500");
  });

  it("rejects a fully redeemed coupon", async () => {
    const coupon = await makeCoupon({ usageLimit: 1 });
    await reserveCoupon(coupon.id);
    const error = await rejection(
      validateCouponForOrder(coupon.code, actor.id, 200),
    );
    expect(error.message).toContain("fully redeemed");
  });

  it("enforces the per-customer quota from order history", async () => {
    const coupon = await makeCoupon({ usageLimit: 10, perCustomerLimit: 1 });

    const product = await makeProduct();
    await fillCart([{ product, qty: 1 }]);
    await placeOrder(actor, orderInput({ couponCode: coupon.code }));

    const error = await rejection(
      validateCouponForOrder(coupon.code, actor.id, 200),
    );
    expect(error.message).toContain("already used");

    // The other customer is unaffected.
    const other = await validateCouponForOrder(coupon.code, otherActor.id, 200);
    expect(other.discountAmount).toBe(50);
  });
});

/* ------------------------------------------------------------------ */
/* Reservation (race-safe quota)                                       */
/* ------------------------------------------------------------------ */

describe("coupon reservation", () => {
  it("reserves a slot and releases it again", async () => {
    const coupon = await makeCoupon({ usageLimit: 2 });
    await reserveCoupon(coupon.id);
    expect((await Coupon.findById(coupon.id).lean())?.usedCount).toBe(1);

    await releaseCoupon(coupon.id);
    expect((await Coupon.findById(coupon.id).lean())?.usedCount).toBe(0);
  });

  it("refuses to reserve the last slot twice", async () => {
    const coupon = await makeCoupon({ usageLimit: 1 });
    await reserveCoupon(coupon.id);

    const error = await rejection(reserveCoupon(coupon.id));
    expect(error.statusCode).toBe(409);
    expect((await Coupon.findById(coupon.id).lean())?.usedCount).toBe(1);
  });

  it("refuses to reserve an inactive coupon", async () => {
    const coupon = await makeCoupon({ isActive: false });
    const error = await rejection(reserveCoupon(coupon.id));
    expect(error.statusCode).toBe(409);
  });

  it("release never drives the counter below zero", async () => {
    await releaseCoupon(new mongoose.Types.ObjectId());
    const coupon = await makeCoupon();
    await releaseCoupon(coupon.id);
    expect((await Coupon.findById(coupon.id).lean())?.usedCount).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Placement end-to-end                                                */
/* ------------------------------------------------------------------ */

describe("placeOrder with a coupon", () => {
  it("discounts the bill, snapshots the code and bumps the quota", async () => {
    const coupon = await makeCoupon({ discountValue: 50, usageLimit: 5 });
    const product = await makeProduct();
    await fillCart([{ product, qty: 2 }]);

    const order = await placeOrder(
      actor,
      orderInput({ couponCode: coupon.code }),
    );

    expect(order.subtotal).toBe(200);
    expect(order.discount).toBe(50);
    expect(order.coupon?.code).toBe(coupon.code);
    expect(order.coupon?.discountAmount).toBe(50);
    // 200 − 50 + 60 shipping (below the free-shipping threshold)
    expect(order.total).toBe(210);

    const stored = await Coupon.findById(coupon.id).lean();
    expect(stored?.usedCount).toBe(1);

    const doc = await Order.findOne({ orderNumber: order.orderNumber }).lean();
    expect(doc?.discount).toBe(50);
    expect(doc?.coupon?.code).toBe(coupon.code);
    expect(doc?.total).toBe(210);
  });

  it("places a couponless order with discount 0", async () => {
    const product = await makeProduct();
    await fillCart([{ product, qty: 1 }]);

    const order = await placeOrder(actor, orderInput());

    expect(order.discount).toBe(0);
    expect(order.coupon).toBeUndefined();
    expect(order.total).toBe(160); // 100 + 60 shipping
  });

  it("applies a percentage coupon with a cap", async () => {
    const coupon = await makeCoupon({
      discountType: "percentage",
      discountValue: 50,
      maxDiscount: 25,
      usageLimit: 5,
    });
    const product = await makeProduct({ price: 400 });
    await fillCart([{ product, qty: 1 }]);

    const order = await placeOrder(
      actor,
      orderInput({ couponCode: coupon.code }),
    );

    expect(order.discount).toBe(25); // 50% of 400 = 200, capped to 25
    expect(order.total).toBe(435); // 400 − 25 + 60
  });

  it("refuses an invalid code before touching stock or the cart", async () => {
    const product = await makeProduct({ stock: 5 });
    await fillCart([{ product, qty: 2 }]);

    const error = await rejection(
      placeOrder(actor, orderInput({ couponCode: "GHOST" })),
    );
    expect(error.statusCode).toBe(400);

    const doc = await Product.findById(product).lean();
    expect(doc?.stock).toBe(5);
    const cart = await Cart.findOne({ ownerKind: "user", ownerKey: actor.id }).lean();
    expect(cart?.items).toHaveLength(1);
  });

  it("a failed placement releases the claimed coupon slot", async () => {
    const coupon = await makeCoupon({ discountValue: 50, usageLimit: 5 });
    // Stock 1, cart asks for 2 → the stock loop throws *after* validation
    // but *before* the reservation, so nothing may leak either way;
    // the direct reserve/release pair above covers the compensation.
    const product = await makeProduct({ stock: 1 });
    await fillCart([{ product, qty: 2 }]);

    await rejection(
      placeOrder(actor, orderInput({ couponCode: coupon.code })),
    );

    const stored = await Coupon.findById(coupon.id).lean();
    expect(stored?.usedCount).toBe(0);
  });
});

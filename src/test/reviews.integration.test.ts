import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError } from "@/lib/errors/api-error";
import { listReviewsQuerySchema } from "@/lib/validations/review.schema";
import { Category } from "@/models/Category";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Review } from "@/models/Review";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import {
  createReview,
  getReviewViewerState,
  listProductReviews,
  recomputeProductRating,
} from "@/services/reviews.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Phase 6 integration tests: reviews against a real MongoDB.
 *
 * Eligibility (a delivered order containing the product), the duplicate
 * guard, pending-hiding public list, sorting/pagination and the
 * denormalised `Product.rating` rollup all run through the real
 * services and models — no HTTP layer, no session mock needed because
 * the service takes the user id explicitly.
 *
 * Vitest runs files sequentially (vitest.config.mts) because these
 * suites share one test database when `TEST_MONGODB_URI` is set.
 */

let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  categoryId: string;
  /** Published — the product under review. */
  gadgetId: string;
  /** Published — a second product nobody has received. */
  otherId: string;
  roleId: string;
  /** Has a delivered order containing `gadgetId`. */
  buyerId: string;
  /** Registered, never ordered anything. */
  strangerId: string;
}

let fx: Fixtures;

let orderSeq = 0;
let userSeq = 0;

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

/** Creates a user (unique email per call) and returns their id. */
async function makeUser(name: string): Promise<string> {
  userSeq += 1;
  const user = await User.create({
    name,
    email: `reviewer${userSeq}@shopszoo.test`,
    password: "x".repeat(60),
    role: fx.roleId,
  });
  return user._id.toString();
}

/** Places an order for the user containing the given product line. */
async function makeOrder(
  userId: string,
  productId: string,
  status: "pending" | "delivered",
): Promise<string> {
  orderSeq += 1;
  const order = await Order.create({
    orderNumber: `SZ-T${String(orderSeq).padStart(6, "0")}`,
    user: userId,
    items: [{ product: productId, name: "Reviewable Gadget", slug: "reviewable-gadget", price: 100, qty: 1 }],
    subtotal: 100,
    shippingFee: 60,
    total: 160,
    paymentMethod: "cod",
    status,
    shippingAddress: {
      fullName: "Review Buyer",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
      district: "Dhaka",
      country: "Bangladesh",
    },
    statusHistory: [],
  });
  return order._id.toString();
}

const INPUT = { rating: 5, body: "Excellent quality, would buy again." };

const defaultQuery = () => listReviewsQuerySchema.parse({});

/** Approves a review the way the admin API does, then rebuilds the rollup. */
async function approve(reviewId: string, productId: string): Promise<void> {
  await Review.updateOne({ _id: reviewId }, { $set: { status: "approved" } });
  await recomputeProductRating(productId);
}

beforeAll(async () => {
  if (process.env.TEST_MONGODB_URI) {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
  } else {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri("shopszoo_test");
  }

  await connectDB();

  // Guard: never touch a database whose name doesn't look like a test DB.
  const dbName = mongoose.connection.name;
  if (!/test/i.test(dbName)) {
    throw new Error(
      `Refusing to run tests against non-test database "${dbName}" — set TEST_MONGODB_URI to a *test* database.`,
    );
  }

  await Promise.all([
    Review.deleteMany({}),
    Order.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
  ]);

  // The unique user/product index is part of the contract under test.
  await Promise.all([Review.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const [gadget, other] = await Promise.all([
    Product.create({
      name: "Reviewable Gadget",
      slug: "reviewable-gadget",
      description: "Loves feedback",
      category: category._id,
      price: 100,
      stock: 10,
      status: "published",
    }),
    Product.create({
      name: "Other Gadget",
      slug: "other-gadget",
      description: "Nobody received this one",
      category: category._id,
      price: 80,
      stock: 5,
      status: "published",
    }),
  ]);

  const role = await Role.create({ key: "customer", name: "Customer" });

  fx = {
    categoryId: category._id.toString(),
    gadgetId: gadget._id.toString(),
    otherId: other._id.toString(),
    roleId: role._id.toString(),
    buyerId: "",
    strangerId: "",
  };

  fx.buyerId = await makeUser("Review Buyer");
  await makeOrder(fx.buyerId, fx.gadgetId, "delivered");
  fx.strangerId = await makeUser("Never Ordered");
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  // Self-contained tests: reviews and orders start fresh every time.
  orderSeq = 0;
  await Promise.all([Review.deleteMany({}), Order.deleteMany({})]);
  await Product.updateMany(
    {},
    { $set: { "rating.average": 0, "rating.count": 0 } },
  );
  // The buyer's delivered order is a fixture for most tests.
  await makeOrder(fx.buyerId, fx.gadgetId, "delivered");
});

describe("createReview", () => {
  it("writes a pending review for a delivered purchase", async () => {
    const view = await createReview(fx.buyerId, fx.gadgetId, INPUT);

    expect(view.status).toBe("pending");
    expect(view.rating).toBe(5);
    expect(view.reviewer.name).toBe("Review Buyer");

    const stored = await Review.findOne({ user: fx.buyerId }).lean();
    expect(stored?.status).toBe("pending");
    // The qualifying order is kept for audit.
    expect(stored?.order.toString()).toBeTruthy();
  });

  it("never exposes the reviewer's email in the view", async () => {
    const view = await createReview(fx.buyerId, fx.gadgetId, INPUT);
    expect(view).not.toHaveProperty("email");
    expect(view.reviewer).not.toHaveProperty("email");
    expect(JSON.stringify(view)).not.toContain("@shopszoo.test");
  });

  it("rejects a second review from the same customer with 409", async () => {
    await createReview(fx.buyerId, fx.gadgetId, INPUT);

    const error = await rejection(
      createReview(fx.buyerId, fx.gadgetId, { ...INPUT, rating: 3 }),
    );
    expect(error.statusCode).toBe(409);

    expect(await Review.countDocuments({ user: fx.buyerId })).toBe(1);
  });

  it("rejects a customer who never ordered anything with 403", async () => {
    const error = await rejection(createReview(fx.strangerId, fx.gadgetId, INPUT));
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("received");
  });

  it("rejects a review while the order is still pending with 403", async () => {
    const userId = await makeUser("Still Waiting");
    await makeOrder(userId, fx.gadgetId, "pending");

    const error = await rejection(createReview(userId, fx.gadgetId, INPUT));
    expect(error.statusCode).toBe(403);
  });

  it("answers 404 for a product that does not exist", async () => {
    const error = await rejection(
      createReview(fx.buyerId, "000000000000000000000001", INPUT),
    );
    expect(error.statusCode).toBe(404);
  });

  it("does not count towards the product rollup while pending", async () => {
    await createReview(fx.buyerId, fx.gadgetId, INPUT);

    const product = await Product.findById(fx.gadgetId).lean();
    expect(product?.rating).toEqual({ average: 0, count: 0 });
  });
});

describe("getReviewViewerState", () => {
  it("tells a guest nothing is writable", async () => {
    expect(await getReviewViewerState(null, fx.gadgetId)).toEqual({
      canReview: false,
      reviewed: false,
      existingStatus: null,
    });
  });

  it("lets a delivered buyer review exactly once", async () => {
    expect(await getReviewViewerState(fx.buyerId, fx.gadgetId)).toEqual({
      canReview: true,
      reviewed: false,
      existingStatus: null,
    });

    const review = await createReview(fx.buyerId, fx.gadgetId, INPUT);

    // Phase 14: the viewer state also hands the author their own
    // content so the edit form can pre-fill from it.
    expect(await getReviewViewerState(fx.buyerId, fx.gadgetId)).toEqual({
      canReview: false,
      reviewed: true,
      existingStatus: "pending",
      ownReview: {
        id: review.id,
        rating: INPUT.rating,
        body: INPUT.body,
        status: "pending",
      },
    });
  });

  it("keeps a stranger on the fence", async () => {
    expect(await getReviewViewerState(fx.strangerId, fx.gadgetId)).toEqual({
      canReview: false,
      reviewed: false,
      existingStatus: null,
    });
  });
});

describe("listProductReviews", () => {
  /** Creates a delivered buyer, their review, and optionally approves it. */
  async function seedReview(
    name: string,
    rating: number,
    approved: boolean,
  ): Promise<{ id: string; userId: string }> {
    const userId = await makeUser(name);
    await makeOrder(userId, fx.gadgetId, "delivered");
    const view = await createReview(userId, fx.gadgetId, {
      rating,
      body: `${name} says this product is fine and dandy.`,
    });
    if (approved) await approve(view.id, fx.gadgetId);
    return { id: view.id, userId };
  }

  it("hides pending reviews from the public list", async () => {
    await createReview(fx.buyerId, fx.gadgetId, INPUT);

    const { items, meta } = await listProductReviews(fx.gadgetId, defaultQuery());
    expect(items).toHaveLength(0);
    expect(meta.total).toBe(0);
  });

  it("shows approved reviews with the reviewer's display name", async () => {
    await seedReview("Approved Alice", 4, true);

    const { items, meta } = await listProductReviews(fx.gadgetId, defaultQuery());
    expect(meta.total).toBe(1);
    expect(items[0]!.status).toBe("approved");
    expect(items[0]!.reviewer.name).toBe("Approved Alice");
    expect(JSON.stringify(items)).not.toContain("@shopszoo.test");
  });

  it("only lists reviews of the requested product", async () => {
    await seedReview("Other Product Fan", 5, true);
    const userId = await makeUser("Gadget Fan");
    await makeOrder(userId, fx.gadgetId, "delivered");
    await createReview(userId, fx.gadgetId, INPUT);

    const { meta } = await listProductReviews(fx.otherId, defaultQuery());
    expect(meta.total).toBe(0);
  });

  it("sorts by rating for highest and lowest", async () => {
    await seedReview("Five Star Fan", 5, true);
    await seedReview("Three Star Fan", 3, true);
    await seedReview("Four Star Fan", 4, true);

    const highest = await listProductReviews(fx.gadgetId, {
      ...defaultQuery(),
      sort: "highest",
    });
    expect(highest.items.map((item) => item.rating)).toEqual([5, 4, 3]);

    const lowest = await listProductReviews(fx.gadgetId, {
      ...defaultQuery(),
      sort: "lowest",
    });
    expect(lowest.items.map((item) => item.rating)).toEqual([3, 4, 5]);
  });

  it("paginates with honest meta", async () => {
    await seedReview("First Reviewer", 5, true);
    await seedReview("Second Reviewer", 4, true);
    await seedReview("Third Reviewer", 3, true);

    const page2 = await listProductReviews(fx.gadgetId, {
      ...defaultQuery(),
      limit: 2,
      page: 2,
    });
    expect(page2.items).toHaveLength(1);
    expect(page2.meta).toMatchObject({
      page: 2,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNextPage: false,
      hasPrevPage: true,
    });
  });
});

describe("recomputeProductRating", () => {
  it("averages approved reviews and rounds to one decimal", async () => {
    const buyerReview = await createReview(fx.buyerId, fx.gadgetId, INPUT);
    await approve(buyerReview.id, fx.gadgetId);

    await seedApproved(5);
    await seedApproved(4);

    const product = await Product.findById(fx.gadgetId).lean();
    expect(product?.rating.count).toBe(3);
    expect(product?.rating.average).toBe(4.7); // (5 + 5 + 4) / 3 = 4.666… → 4.7
  });

  it("drops a review that gets rejected and restores it on approval", async () => {
    const buyerReview = await createReview(fx.buyerId, fx.gadgetId, INPUT);
    await approve(buyerReview.id, fx.gadgetId);

    await Review.updateOne({ _id: buyerReview.id }, { $set: { status: "rejected" } });
    await recomputeProductRating(fx.gadgetId);

    let product = await Product.findById(fx.gadgetId).lean();
    expect(product?.rating).toEqual({ average: 0, count: 0 });

    await Review.updateOne({ _id: buyerReview.id }, { $set: { status: "approved" } });
    await recomputeProductRating(fx.gadgetId);

    product = await Product.findById(fx.gadgetId).lean();
    expect(product?.rating).toEqual({ average: 5, count: 1 });
  });

  it("resets to 0/0 when the last approved review disappears", async () => {
    const buyerReview = await createReview(fx.buyerId, fx.gadgetId, INPUT);
    await approve(buyerReview.id, fx.gadgetId);
    await Review.deleteMany({ product: fx.gadgetId });

    await recomputeProductRating(fx.gadgetId);

    const product = await Product.findById(fx.gadgetId).lean();
    expect(product?.rating).toEqual({ average: 0, count: 0 });
  });
});

/** Helper for the rollup tests: a fresh delivered buyer with an approved review. */
async function seedApproved(rating: number): Promise<string> {
  const userId = await makeUser(`Rollup Reviewer ${rating}`);
  await makeOrder(userId, fx.gadgetId, "delivered");
  const view = await createReview(userId, fx.gadgetId, {
    rating,
    body: "Another honest take on this gadget.",
  });
  await approve(view.id, fx.gadgetId);
  return view.id;
}

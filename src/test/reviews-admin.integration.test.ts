import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { requireAuth, requirePermission } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { listAdminReviewsQuerySchema, setReviewStatusSchema } from "@/lib/validations/review.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Review } from "@/models/Review";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { createReview, recomputeProductRating } from "@/services/reviews.service";
import {
  deleteReview,
  getReviewAdmin,
  listAdminReviews,
  setReviewStatus,
} from "@/services/reviews-admin.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover. The
// moderation tests perform several sequential writes (update + audit +
// rollup + re-read), so they get a wider window than the other suites.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 6 integration tests: admin review moderation.
 *
 * Covers the dashboard read model (queue filters, search, detail with
 * the qualifying order) and the guarded write model (state-machine
 * transitions, the conditional-update race, rollup rebuilds, the audit
 * trail). Permission probes run through the real `requirePermission()`
 * guard with a mocked session, so the RBAC rules asserted here are the
 * same ones the routes execute — including the inline
 * `hasPermission("reviews", "approve")` check on the status route.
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
  categoryId: string;
  /** Customer role — assigned to review-writing users. */
  roleId: string;
  /** Published — the product under review. */
  productId: string;
  /** Published — a second product for label/search tests. */
  otherId: string;
  buyerId: string;
  superAdminId: string;
  /** Moderator with `reviews:view` only. */
  viewerId: string;
  /** Moderator with `reviews:approve` only. */
  approverId: string;
  /** Moderator with `reviews:delete` only. */
  deleterId: string;
  /** Moderator with no reviews permissions at all. */
  outsiderId: string;
}

let fx: Fixtures;

let seq = 0;
let userSeq = 0;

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

/** The super-admin actor the moderation helpers act as. */
const superAdminActor = () => ({
  id: fx.superAdminId,
  name: "Super Admin",
  email: "admin@shopszoo.test",
  role: "super_admin" as const,
  permissions: [],
  isBlocked: false,
});

/** Creates a user (unique email per call) and returns their id. */
async function makeUser(name: string): Promise<string> {
  userSeq += 1;
  const user = await User.create({
    name,
    email: `rev${userSeq}@shopszoo.test`,
    password: "x".repeat(60),
    role: fx.roleId,
  });
  return user._id.toString();
}

/** Places an order for the user containing the product line. */
async function makeOrder(
  userId: string,
  productId: string,
  status: "pending" | "delivered",
): Promise<{ id: string; orderNumber: string }> {
  seq += 1;
  const orderNumber = `SZ-R${String(700000 + seq).padStart(6, "0")}`;
  const doc = await Order.create({
    orderNumber,
    user: userId,
    items: [
      {
        product: productId,
        name: "Reviewable Gadget",
        slug: "reviewable-gadget",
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
      fullName: "Review Buyer",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
      district: "Dhaka",
      country: "Bangladesh",
    },
    statusHistory: [{ status, at: new Date(), byName: "Review Buyer" }],
  });
  return { id: doc._id.toString(), orderNumber };
}

/**
 * Seeds a delivered buyer with one review, optionally moving it to a
 * moderation state the way the admin API would.
 */
async function seedReview(
  name: string,
  rating: number,
  status: "pending" | "approved" | "rejected" = "pending",
  productId: string = fx.productId,
): Promise<{ id: string; userId: string }> {
  const userId = await makeUser(name);
  await makeOrder(userId, productId, "delivered");
  const view = await createReview(userId, productId, {
    rating,
    body: `${name} shares an honest opinion about this gadget.`,
  });
  if (status !== "pending") {
    await Review.updateOne({ _id: view.id }, { $set: { status } });
    await recomputeProductRating(productId);
  }
  return { id: view.id, userId };
}

const INPUT = { rating: 5, body: "Excellent quality, would buy again." };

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
    Review.deleteMany({}),
    Order.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);

  await Promise.all([Review.init(), Order.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const [product, other] = await Promise.all([
    Product.create({
      name: "Reviewable Gadget",
      slug: "reviewable-gadget",
      description: "Fixture for the admin review suite",
      category: category._id,
      price: 100,
      stock: 8,
      status: "published",
    }),
    Product.create({
      name: "Other Gadget",
      slug: "other-gadget",
      description: "Second product for label tests",
      category: category._id,
      price: 80,
      stock: 5,
      status: "published",
    }),
  ]);

  const [customerRole, adminRole, modRole] = await Promise.all([
    Role.create({ key: "customer", name: "Customer" }),
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
  ]);

  const [buyer, superAdmin, viewer, approver, deleter, outsider] = await Promise.all([
    User.create({
      name: "Review Buyer",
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
      name: "Queue Viewer",
      email: "viewer@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["reviews:view"],
    }),
    User.create({
      name: "Review Approver",
      email: "approver@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["reviews:approve"],
    }),
    User.create({
      name: "Review Deleter",
      email: "deleter@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["reviews:delete"],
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
    categoryId: category._id.toString(),
    roleId: customerRole._id.toString(),
    productId: product._id.toString(),
    otherId: other._id.toString(),
    buyerId: buyer._id.toString(),
    superAdminId: superAdmin._id.toString(),
    viewerId: viewer._id.toString(),
    approverId: approver._id.toString(),
    deleterId: deleter._id.toString(),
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
    Review.deleteMany({}),
    Order.deleteMany({}),
    ActivityLog.deleteMany({}),
    Product.updateMany(
      {},
      { $set: { "rating.average": 0, "rating.count": 0 } },
    ),
  ]);
  // The buyer's delivered order is a fixture for most tests.
  await makeOrder(fx.buyerId, fx.productId, "delivered");
});

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

describe("listAdminReviews", () => {
  it("lists newest first with reviewer and product labels", async () => {
    const first = await seedReview("First Reviewer", 5);
    const second = await seedReview("Second Reviewer", 3);

    const { items, meta } = await listAdminReviews(listAdminReviewsQuerySchema.parse({}));

    expect(meta.total).toBe(2);
    expect(items.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(items[0]).toMatchObject({
      rating: 3,
      status: "pending",
      reviewer: {
        id: second.userId,
        name: "Second Reviewer",
        email: "rev2@shopszoo.test",
      },
      product: {
        id: fx.productId,
        name: "Reviewable Gadget",
        slug: "reviewable-gadget",
      },
    });
  });

  it("filters by moderation status", async () => {
    await seedReview("Still Pending", 5);
    await seedReview("Already Approved", 4, "approved");
    await seedReview("Already Rejected", 2, "rejected");

    const pending = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ status: "pending" }),
    );
    expect(pending.items).toHaveLength(1);
    expect(pending.items[0].status).toBe("pending");

    const rejected = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ status: "rejected" }),
    );
    expect(rejected.items).toHaveLength(1);

    const all = await listAdminReviews(listAdminReviewsQuerySchema.parse({ status: "all" }));
    expect(all.meta.total).toBe(3);
  });

  it("searches by reviewer, product and review text", async () => {
    const karimId = (await seedReview("Karim Searcher", 5)).userId;
    const other = await seedReview("Jamal Writer", 4);
    await Review.updateOne(
      { _id: other.id },
      { $set: { title: "Solid build", body: "The aluminium casing feels premium." } },
    );

    const byName = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ q: "karim" }),
    );
    expect(byName.items).toHaveLength(1);

    const karim = await User.findById(karimId).lean();
    const byEmail = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ q: karim!.email }),
    );
    expect(byEmail.items.map((item) => item.reviewer.name)).toContain("Karim Searcher");

    const byProduct = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ q: "reviewable-gadget" }),
    );
    expect(byProduct.meta.total).toBe(2);

    const byTitle = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ q: "aluminium" }),
    );
    expect(byTitle.items.map((item) => item.id)).toEqual([other.id]);

    const noMatch = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ q: "nobody@example.com" }),
    );
    expect(noMatch.items).toHaveLength(0);
  });

  it("treats regex metacharacters in q as literals", async () => {
    await seedReview("Literal Larry", 5);

    const weird = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ q: "Gadget (" }),
    );
    expect(weird.items).toHaveLength(0);
  });

  it("paginates with honest meta", async () => {
    await seedReview("Page One", 5);
    await seedReview("Page Two", 4);
    await seedReview("Page Three", 3);

    const page1 = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ page: 1, limit: 2 }),
    );
    const page2 = await listAdminReviews(
      listAdminReviewsQuerySchema.parse({ page: 2, limit: 2 }),
    );
    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(1);
    expect(page1.meta.hasNextPage).toBe(true);
    expect(page2.meta.hasPrevPage).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Detail                                                              */
/* ------------------------------------------------------------------ */

describe("getReviewAdmin", () => {
  it("returns full detail with the qualifying order number", async () => {
    const buyerOrder = await Order.findOne({ user: fx.buyerId }).lean();
    const view = await createReview(fx.buyerId, fx.productId, INPUT);

    const detail = await getReviewAdmin(view.id);

    expect(detail).toMatchObject({
      id: view.id,
      rating: 5,
      status: "pending",
      reviewer: {
        id: fx.buyerId,
        name: "Review Buyer",
        email: "buyer@shopszoo.test",
      },
      product: {
        id: fx.productId,
        name: "Reviewable Gadget",
        slug: "reviewable-gadget",
      },
      order: { id: buyerOrder!._id.toString(), orderNumber: buyerOrder!.orderNumber },
    });
  });

  it("answers 404 for a review that does not exist", async () => {
    const error = await rejection(getReviewAdmin("000000000000000000000099"));
    expect(error.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Status transition                                                    */
/* ------------------------------------------------------------------ */

describe("setReviewStatus", () => {
  it("approves a pending review and rebuilds the rollup", async () => {
    const view = await createReview(fx.buyerId, fx.productId, INPUT);

    const detail = await setReviewStatus(
      view.id,
      setReviewStatusSchema.parse({ status: "approved", note: "Verified purchase" }),
      superAdminActor(),
    );

    expect(detail.status).toBe("approved");

    const product = await Product.findById(fx.productId).lean();
    expect(product?.rating).toEqual({ average: 5, count: 1 });

    const log = await ActivityLog.findOne({ targetId: view.id }).lean();
    expect(log).not.toBeNull();
    expect(String(log?.actor)).toBe(fx.superAdminId);
    expect(log?.actorRole).toBe("super_admin");
    expect(log?.action).toBe("status_changed");
    expect(log?.module).toBe("reviews");
    expect(log?.targetModel).toBe("Review");
    expect(log?.description).toContain("pending → approved");
    expect(log?.metadata?.["from"]).toBe("pending");
    expect(log?.metadata?.["to"]).toBe("approved");
    expect(log?.metadata?.["note"]).toBe("Verified purchase");
  });

  it("keeps a rejected review out of the rollup", async () => {
    const view = await createReview(fx.buyerId, fx.productId, INPUT);

    await setReviewStatus(
      view.id,
      setReviewStatusSchema.parse({ status: "rejected" }),
      superAdminActor(),
    );

    const product = await Product.findById(fx.productId).lean();
    expect(product?.rating).toEqual({ average: 0, count: 0 });
  });

  it("pulls a published review from the rollup and restores it on re-approval", async () => {
    const view = await seedReview("Toggle Tester", 4, "approved");
    let product = await Product.findById(fx.productId).lean();
    expect(product?.rating).toEqual({ average: 4, count: 1 });

    await setReviewStatus(
      view.id,
      setReviewStatusSchema.parse({ status: "rejected" }),
      superAdminActor(),
    );
    product = await Product.findById(fx.productId).lean();
    expect(product?.rating).toEqual({ average: 0, count: 0 });

    await setReviewStatus(
      view.id,
      setReviewStatusSchema.parse({ status: "approved" }),
      superAdminActor(),
    );
    product = await Product.findById(fx.productId).lean();
    expect(product?.rating).toEqual({ average: 4, count: 1 });
  });

  it("refuses a no-op transition with 400", async () => {
    const view = await seedReview("Noop Ned", 5, "approved");

    const error = await rejection(
      setReviewStatus(
        view.id,
        setReviewStatusSchema.parse({ status: "approved" }),
        superAdminActor(),
      ),
    );

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain('already "approved"');
    expect(await ActivityLog.countDocuments({})).toBe(0);
  });

  it("refuses an illegal transition with the allowed targets in details", async () => {
    const view = await seedReview("Jumper Jane", 5, "approved");

    // `pending` is never a moderation target — only reachable by calling
    // the service directly (the route schema only accepts approved|rejected).
    const error = await rejection(
      setReviewStatus(
        view.id,
        { status: "pending" } as never,
        superAdminActor(),
      ),
    );

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain('from "approved" to "pending"');
    expect(error.details).toEqual({ allowed: ["rejected"] });

    const fresh = await Review.findById(view.id).lean();
    expect(fresh?.status).toBe("approved");
  });

  it("answers 409 when someone else moderates first", async () => {
    const view = await seedReview("Racy Rita", 5, "pending");

    const spy = vi
      .spyOn(Review, "findOneAndUpdate")
      .mockResolvedValueOnce(null as never);

    const error = await rejection(
      setReviewStatus(
        view.id,
        setReviewStatusSchema.parse({ status: "approved" }),
        superAdminActor(),
      ),
    );
    spy.mockRestore();

    expect(error.statusCode).toBe(409);

    const fresh = await Review.findById(view.id).lean();
    expect(fresh?.status).toBe("pending");
    expect(await ActivityLog.countDocuments({})).toBe(0);
  });

  it("answers 404 for a review that does not exist", async () => {
    const error = await rejection(
      setReviewStatus(
        "000000000000000000000098",
        setReviewStatusSchema.parse({ status: "approved" }),
        superAdminActor(),
      ),
    );
    expect(error.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Delete                                                              */
/* ------------------------------------------------------------------ */

describe("deleteReview", () => {
  it("deletes the review, rebuilds the rollup and writes an audit entry", async () => {
    const kept = await seedReview("Kept Reviewer", 5, "approved");
    const doomed = await seedReview("Doomed Reviewer", 3, "approved");
    let product = await Product.findById(fx.productId).lean();
    expect(product?.rating).toEqual({ average: 4, count: 2 });

    const result = await deleteReview(doomed.id, superAdminActor());

    expect(result).toEqual({ id: doomed.id });
    expect(await Review.findById(doomed.id).lean()).toBeNull();

    product = await Product.findById(fx.productId).lean();
    expect(product?.rating).toEqual({ average: 5, count: 1 });

    const log = await ActivityLog.findOne({ targetId: doomed.id }).lean();
    expect(log).not.toBeNull();
    expect(String(log?.actor)).toBe(fx.superAdminId);
    expect(log?.action).toBe("deleted");
    expect(log?.module).toBe("reviews");
    expect(log?.targetModel).toBe("Review");

    // The surviving review is untouched.
    expect(await Review.findById(kept.id).lean()).not.toBeNull();
  });

  it("answers 404 for a review that does not exist", async () => {
    const error = await rejection(deleteReview("000000000000000000000097", superAdminActor()));
    expect(error.statusCode).toBe(404);
    expect(await ActivityLog.countDocuments({})).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the routes run)                 */
/* ------------------------------------------------------------------ */

describe("reviews RBAC guards", () => {
  it("lets a super admin through every reviews permission", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("reviews", "view")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
    await expect(requirePermission("reviews", "approve")).resolves.toBeTruthy();
    await expect(requirePermission("reviews", "delete")).resolves.toBeTruthy();
  });

  it("lets a view-only moderator read but not moderate or delete", async () => {
    signIn(fx.viewerId, "moderator", "Queue Viewer");

    await expect(requirePermission("reviews", "view")).resolves.toMatchObject({
      id: fx.viewerId,
    });

    const approveDenied = await rejection(requirePermission("reviews", "approve"));
    expect(approveDenied.statusCode).toBe(403);
    expect(approveDenied.message).toContain("reviews:approve");

    expect((await rejection(requirePermission("reviews", "delete"))).statusCode).toBe(403);
  });

  it("lets an approve-only moderator moderate, but not read or delete", async () => {
    signIn(fx.approverId, "moderator", "Review Approver");

    await expect(requirePermission("reviews", "approve")).resolves.toBeTruthy();

    expect((await rejection(requirePermission("reviews", "view"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("reviews", "delete"))).statusCode).toBe(403);

    // The status route's inline check reads the same database truth.
    const actor = await requireAuth();
    expect(hasPermission(actor.role, actor.permissions, "reviews", "approve")).toBe(true);
    expect(hasPermission(actor.role, actor.permissions, "reviews", "delete")).toBe(false);
  });

  it("lets a delete-only moderator delete, but not read or moderate", async () => {
    signIn(fx.deleterId, "moderator", "Review Deleter");

    await expect(requirePermission("reviews", "delete")).resolves.toBeTruthy();

    expect((await rejection(requirePermission("reviews", "view"))).statusCode).toBe(403);
    expect((await rejection(requirePermission("reviews", "approve"))).statusCode).toBe(403);
  });

  it("denies a moderator with no reviews permissions", async () => {
    signIn(fx.outsiderId, "moderator", "Outsider Moderator");

    for (const action of ["view", "approve", "delete"] as const) {
      const error = await rejection(requirePermission("reviews", action));
      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error.statusCode).toBe(403);
      expect(error.message).toContain(`reviews:${action}`);
    }
  });

  it("denies customers outright", async () => {
    signIn(fx.buyerId, "customer", "Review Buyer");

    const error = await rejection(requirePermission("reviews", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("reviews", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

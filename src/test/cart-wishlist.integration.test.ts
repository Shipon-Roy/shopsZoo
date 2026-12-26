import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { CART_LIMITS, STORE_SETTINGS_DEFAULTS } from "@/config/constants";
import { connectDB } from "@/lib/db";
import { ApiError, UnauthorizedError } from "@/lib/errors/api-error";
import { requireAuth } from "@/lib/auth/guards";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { StoreSetting } from "@/models/StoreSetting";
import { User } from "@/models/User";
import { WishlistItem } from "@/models/WishlistItem";
import {
  addItem,
  clearCart,
  getCart,
  purgeProductFromCarts,
  removeItem,
  resolveCartContext,
  updateItem,
} from "@/services/cart.service";
import {
  addWishlistItem,
  listWishlist,
  removeWishlistItem,
} from "@/services/wishlist.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 5 integration tests: cart + wishlist against a real MongoDB.
 *
 * The session is mocked at `@/lib/auth/session` so one file can exercise
 * both anonymous (guest cookie) and signed-in flows — including the
 * guest→user cart merge — without an HTTP layer. Everything else runs
 * through the real services, models and hydration code.
 *
 * Cart and wishlist rows are wiped before every test so each case is
 * self-contained; the catalogue fixtures are read-only (a test that needs
 * a throwaway product creates its own). Vitest runs files sequentially
 * (vitest.config.mts) because these suites share one test database when
 * `TEST_MONGODB_URI` is set.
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
  /** Published, stock 10, ৳100 — the happy path. */
  inStockId: string;
  /** Published, stock 2, ৳50 — drives stockLimited/maxQty. */
  lowStockId: string;
  /** Draft — never purchasable, never wishlishtable. */
  draftId: string;
  userId: string;
}

let fx: Fixtures;

const GUEST_A = "11111111-2222-3333-4444-555555555555";
const GUEST_B = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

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

/** Guest context that never mints (reads) or always mints (mutations). */
function guest(key: string | null, mint = false) {
  return resolveCartContext({ guestKey: key, mint });
}

/** Signed-in context (session mocked on; DB user must exist). */
async function signedIn(guestKey: string | null = null) {
  sessionState.user = {
    id: fx.userId,
    email: "phase5@shopszoo.test",
    name: "Phase 5 Tester",
    role: "customer",
    isBlocked: false,
  };
  return resolveCartContext({ guestKey, mint: false });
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
    Cart.deleteMany({}),
    WishlistItem.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
  ]);

  // The unique owner/wishlist indexes are part of the contract under test.
  await Promise.all([Cart.init(), WishlistItem.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });

  const [inStock, lowStock, draft] = await Promise.all([
    Product.create({
      name: "In Stock Gadget",
      slug: "in-stock-gadget",
      description: "Plenty of stock",
      category: category._id,
      price: 100,
      stock: 10,
      status: "published",
    }),
    Product.create({
      name: "Low Stock Gadget",
      slug: "low-stock-gadget",
      description: "Only two left",
      category: category._id,
      price: 50,
      stock: 2,
      status: "published",
    }),
    Product.create({
      name: "Draft Gadget",
      slug: "draft-gadget",
      description: "Not for sale yet",
      category: category._id,
      price: 80,
      stock: 5,
      status: "draft",
    }),
  ]);

  const role = await Role.create({ key: "customer", name: "Customer" });
  const user = await User.create({
    name: "Phase 5 Tester",
    email: "phase5@shopszoo.test",
    password: "x".repeat(60),
    role: role._id,
  });

  fx = {
    categoryId: category._id.toString(),
    inStockId: inStock._id.toString(),
    lowStockId: lowStock._id.toString(),
    draftId: draft._id.toString(),
    userId: user._id.toString(),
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
  // Self-contained tests: carts and wishlists start empty every time.
  await Promise.all([Cart.deleteMany({}), WishlistItem.deleteMany({})]);
});

/* ------------------------------------------------------------------ */
/* Guest cart                                                          */
/* ------------------------------------------------------------------ */

describe("guest cart", () => {
  it("stays empty for a cookie-less read and mints only on mutation", async () => {
    const read = await guest(null, false);
    expect(read.owner).toBeNull();
    expect(read.minted).toBe(false);
    expect(await getCart(read)).toMatchObject({ items: [], totalQty: 0 });

    const mutation = await guest(null, true);
    expect(mutation.minted).toBe(true);
    expect(mutation.guestKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(mutation.owner).toEqual({ kind: "guest", key: mutation.guestKey });
  });

  it("adds a product and hydrates name, price and totals from the catalogue", async () => {
    const context = await guest(GUEST_A, true);
    const view = await addItem(context, fx.inStockId, 2);

    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({
      product: fx.inStockId,
      name: "In Stock Gadget",
      slug: "in-stock-gadget",
      price: 100,
      qty: 2,
      available: true,
      stockLimited: false,
      lineTotal: 200,
      // min(stock=10, MAX_QTY) — the stepper can't offer more than exists.
      maxQty: 10,
      image: null,
    });
    expect(view.totals.subtotal).toBe(200);
    expect(view.totalQty).toBe(2);
    expect(view.hasUnavailable).toBe(false);
  });

  it("prices shipping from the saved store settings rule", async () => {
    await StoreSetting.create({
      key: "store",
      ...STORE_SETTINGS_DEFAULTS,
      shippingFee: 120,
      freeShippingThreshold: 1000,
    });

    try {
      const context = await guest(GUEST_A, true);
      const below = await addItem(context, fx.inStockId, 2);
      expect(below.shipping).toEqual({ fee: 120, freeOver: 1000 });
      expect(below.orderingPaused).toBe(false);
      expect(below.orderingPausedMessage).toBe("");
      expect(below.totals.subtotal).toBe(200);
      expect(below.totals.shippingFee).toBe(120);
      expect(below.totals.total).toBe(320);
      expect(below.totals.freeShipping).toBe(false);

      const atThreshold = await updateItem(context, below.items[0].id, 10);
      expect(atThreshold.totals.subtotal).toBe(1000);
      expect(atThreshold.totals.shippingFee).toBe(0);
      expect(atThreshold.totals.freeShipping).toBe(true);
      expect(atThreshold.totals.total).toBe(1000);
    } finally {
      await StoreSetting.deleteMany({});
    }
  });

  it("exposes the ordering pause state and message on the cart view", async () => {
    const context = await guest(GUEST_A, true);
    const open = await addItem(context, fx.inStockId, 1);
    expect(open.orderingPaused).toBe(false);
    expect(open.orderingPausedMessage).toBe("");

    await StoreSetting.create({
      key: "store",
      ...STORE_SETTINGS_DEFAULTS,
      ordersPaused: true,
      ordersPausedMessage: "Back after Eid.",
    });

    try {
      const paused = await getCart(context);
      expect(paused.orderingPaused).toBe(true);
      expect(paused.orderingPausedMessage).toBe("Back after Eid.");

      // A blank saved message falls back to the shared default copy.
      await StoreSetting.updateOne(
        { key: "store" },
        { $set: { ordersPausedMessage: "  " } },
      );
      const fallback = await getCart(context);
      expect(fallback.orderingPaused).toBe(true);
      expect(fallback.orderingPausedMessage).toContain("not accepting new orders");
    } finally {
      await StoreSetting.deleteMany({});
    }
  });

  it("increments an existing line instead of duplicating it", async () => {
    const context = await guest(GUEST_A, false);
    const first = await addItem(context, fx.inStockId, 1);
    const second = await addItem(context, fx.inStockId, 3);

    expect(second.items).toHaveLength(1);
    expect(second.items[0].qty).toBe(4);
    // The line id is stable across increments (PATCH/DELETE targets it).
    expect(second.items[0].id).toBe(first.items[0].id);

    const carts = await Cart.countDocuments({ ownerKind: "guest", ownerKey: GUEST_A });
    expect(carts).toBe(1);
  });

  it("clamps a line at MAX_QTY even when adds overshoot", async () => {
    const context = await guest(GUEST_B, true);
    await addItem(context, fx.inStockId, 60);
    const view = await addItem(context, fx.inStockId, 60);

    expect(view.items[0].qty).toBe(CART_LIMITS.MAX_QTY);
  });

  it("keeps two guest ids in two separate carts", async () => {
    const a = await guest(GUEST_A, false);
    const b = await guest(GUEST_B, false);
    await addItem(a, fx.inStockId, 1);
    await addItem(b, fx.lowStockId, 1);

    const viewA = await getCart(a);
    expect(viewA.items).toHaveLength(1);
    expect(viewA.items[0].product).toBe(fx.inStockId);

    const viewB = await getCart(b);
    expect(viewB.items).toHaveLength(1);
    expect(viewB.items[0].product).toBe(fx.lowStockId);
  });

  it("refuses to add a draft product (400) or a missing one (404)", async () => {
    const context = await guest(GUEST_A, false);

    const draft = await rejection(addItem(context, fx.draftId, 1));
    expect(draft.statusCode).toBe(400);
    expect(draft.message).toContain("not available for purchase");

    const missing = await rejection(
      addItem(context, new mongoose.Types.ObjectId().toString(), 1),
    );
    expect(missing.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Line mutations                                                      */
/* ------------------------------------------------------------------ */

describe("cart line mutations", () => {
  it("sets an exact quantity, removes the line, then 404s", async () => {
    const context = await guest(GUEST_A, false);
    const view = await addItem(context, fx.inStockId, 1);
    const lineId = view.items[0].id;

    const updated = await updateItem(context, lineId, 7);
    expect(updated.items[0].qty).toBe(7);

    const afterRemove = await removeItem(context, lineId);
    expect(afterRemove.items).toHaveLength(0);

    const again = await rejection(removeItem(context, lineId));
    expect(again.statusCode).toBe(404);
  });

  it("rejects a line id that belongs to a different cart", async () => {
    const ownerA = await guest(GUEST_A, false);
    const ownerB = await guest(GUEST_B, false);
    const view = await addItem(ownerA, fx.inStockId, 1);

    const stolen = await rejection(updateItem(ownerB, view.items[0].id, 5));
    expect(stolen.statusCode).toBe(404);

    const stolenDelete = await rejection(removeItem(ownerB, view.items[0].id));
    expect(stolenDelete.statusCode).toBe(404);
  });

  it("clears the cart and stays idempotent", async () => {
    const context = await guest(GUEST_A, false);
    await addItem(context, fx.inStockId, 2);
    await addItem(context, fx.lowStockId, 1);

    const cleared = await clearCart(context);
    expect(cleared.items).toHaveLength(0);
    expect(cleared.totals.total).toBe(0);

    const again = await clearCart(context);
    expect(again.items).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Hydration flags                                                     */
/* ------------------------------------------------------------------ */

describe("cart hydration", () => {
  it("flags an unpublished product as unavailable and excludes it from totals", async () => {
    const context = await guest(GUEST_A, false);
    await addItem(context, fx.inStockId, 1);
    await addItem(context, fx.lowStockId, 1);

    // The store takes the second product offline (status change — no purge).
    await Product.updateOne({ _id: fx.lowStockId }, { $set: { status: "draft" } });

    try {
      const view = await getCart(context);
      expect(view.items).toHaveLength(2);

      const offline = view.items.find((item) => item.product === fx.lowStockId);
      expect(offline).toMatchObject({
        available: false,
        stockLimited: false,
        lineTotal: 0,
      });

      expect(view.hasUnavailable).toBe(true);
      expect(view.totalQty).toBe(1);
      // Only the available line bills: 1 × ৳100, not the draft.
      expect(view.totals.subtotal).toBe(100);
    } finally {
      await Product.updateOne({ _id: fx.lowStockId }, { $set: { status: "published" } });
    }
  });

  it("marks a line stockLimited when stock cannot cover the quantity", async () => {
    const context = await guest(GUEST_B, false);
    await addItem(context, fx.lowStockId, 2);

    const view = await getCart(context);
    expect(view.items[0]).toMatchObject({
      stockLimited: false,
      maxQty: 2,
      stock: 2,
    });

    // Simulate the last unit being sold elsewhere.
    await Product.updateOne({ _id: fx.lowStockId }, { $set: { stock: 1 } });
    try {
      const scarce = await getCart(context);
      expect(scarce.items[0].stockLimited).toBe(true);
      expect(scarce.items[0].maxQty).toBe(1);
    } finally {
      await Product.updateOne({ _id: fx.lowStockId }, { $set: { stock: 2 } });
    }
  });

  it("surfaces a deleted product as an unavailable placeholder line", async () => {
    // Throwaway product so the shared fixtures stay intact.
    const doomed = await Product.create({
      name: "Doomed Gadget",
      slug: "doomed-gadget",
      description: "About to be deleted",
      category: fx.categoryId,
      price: 40,
      stock: 3,
      status: "published",
    });
    const doomedId = doomed._id.toString();

    const context = await guest(GUEST_A, false);
    await addItem(context, doomedId, 2);

    await Product.deleteOne({ _id: doomedId });

    const view = await getCart(context);
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({
      available: false,
      name: "Product no longer available",
      price: 0,
      lineTotal: 0,
    });
    expect(view.totals.subtotal).toBe(0);
    expect(view.totalQty).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Guest → user merge                                                  */
/* ------------------------------------------------------------------ */

describe("guest cart merge on sign-in", () => {
  it("merges into the user cart, preserves line ids, sums qty and clears the guest doc", async () => {
    // A guest fills a cart before signing in…
    const guestContext = await guest(GUEST_A, true);
    await addItem(guestContext, fx.inStockId, 2);
    const guestSecond = await addItem(guestContext, fx.lowStockId, 1);
    const guestAdoptedLineId = guestSecond.items.find(
      (item) => item.product === fx.lowStockId,
    )!.id;

    // …while the signed-in user already has the same product.
    const userContext = await signedIn();
    const userView = await addItem(userContext, fx.inStockId, 3);
    const userLineId = userView.items[0].id;

    // First authenticated cart access carries the guest cookie.
    const merged = await signedIn(GUEST_A);
    expect(merged.merged).toBe(true);
    expect(merged.owner).toEqual({ kind: "user", key: fx.userId });

    const view = await getCart(merged);
    expect(view.items).toHaveLength(2);

    const shared = view.items.find((item) => item.product === fx.inStockId);
    expect(shared?.qty).toBe(5); // 3 + 2, summed not replaced
    expect(shared?.id).toBe(userLineId); // the user's line wins the id

    // The guest-only line kept its pre-login id, so a qty stepper rendered
    // before sign-in still PATCHes the right line afterwards.
    const adopted = view.items.find((item) => item.product === fx.lowStockId);
    expect(adopted?.qty).toBe(1);
    expect(adopted?.id).toBe(guestAdoptedLineId);

    // Guest document is gone.
    expect(
      await Cart.exists({ ownerKind: "guest", ownerKey: GUEST_A }),
    ).toBeNull();

    // A second access with the same (now stale) cookie is not a merge.
    const again = await signedIn(GUEST_A);
    expect(again.merged).toBe(false);
  });

  it("clamps merged quantities at MAX_QTY", async () => {
    const guestContext = await guest(GUEST_B, true);
    await addItem(guestContext, fx.inStockId, 60);

    const userContext = await signedIn();
    await addItem(userContext, fx.inStockId, 60);

    const merged = await signedIn(GUEST_B);
    const view = await getCart(merged);
    expect(view.items).toHaveLength(1);
    expect(view.items[0].qty).toBe(CART_LIMITS.MAX_QTY);
  });

  it("drops an empty guest cart without flagging a merge", async () => {
    const emptyKey = "99999999-8888-7777-6666-555555555555";
    const merged = await signedIn(emptyKey);
    expect(merged.merged).toBe(false);
    expect(await Cart.exists({ ownerKind: "guest", ownerKey: emptyKey })).toBeNull();
  });

  it("treats a blocked account as signed out (no merge, no user cart)", async () => {
    // The guard reads blocked status from the *database*, not the session.
    await User.updateOne({ _id: fx.userId }, { $set: { isBlocked: true } });
    sessionState.user = {
      id: fx.userId,
      email: "phase5@shopszoo.test",
      name: "Phase 5 Tester",
      role: "customer",
      isBlocked: true,
    };

    try {
      // loadAuthContext throws for a blocked account; resolve falls back to
      // the guest path, so the cookie cart keeps working but is not merged.
      const context = await resolveCartContext({ guestKey: GUEST_A, mint: false });
      expect(context.owner).toEqual({ kind: "guest", key: GUEST_A });
      expect(context.merged).toBe(false);
    } finally {
      await User.updateOne({ _id: fx.userId }, { $set: { isBlocked: false } });
    }
  });
});

/* ------------------------------------------------------------------ */
/* Wishlist                                                            */
/* ------------------------------------------------------------------ */

describe("wishlist", () => {
  it("requires a signed-in user (401 for guests)", async () => {
    sessionState.user = null;
    const error = await rejection(requireAuth());
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });

  it("adds a published product and hydrates it", async () => {
    const view = await addWishlistItem(fx.userId, fx.inStockId);
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({
      product: fx.inStockId,
      name: "In Stock Gadget",
      price: 100,
      available: true,
    });
    expect(view.totalQty).toBe(1);
  });

  it("answers 409 for a duplicate save", async () => {
    await addWishlistItem(fx.userId, fx.inStockId);

    const error = await rejection(addWishlistItem(fx.userId, fx.inStockId));
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("already in your wishlist");

    // Still exactly one row.
    expect(await WishlistItem.countDocuments({ user: fx.userId })).toBe(1);
  });

  it("refuses drafts (400) and missing products (404)", async () => {
    const draft = await rejection(addWishlistItem(fx.userId, fx.draftId));
    expect(draft.statusCode).toBe(400);

    const missing = await rejection(
      addWishlistItem(fx.userId, new mongoose.Types.ObjectId().toString()),
    );
    expect(missing.statusCode).toBe(404);
  });

  it("removes a saved product; removing again is 404", async () => {
    await addWishlistItem(fx.userId, fx.lowStockId);
    const view = await removeWishlistItem(fx.userId, fx.lowStockId);
    expect(view.items.some((item) => item.product === fx.lowStockId)).toBe(false);

    const again = await rejection(removeWishlistItem(fx.userId, fx.lowStockId));
    expect(again.statusCode).toBe(404);
  });

  it("keeps wishlists per user", async () => {
    const otherUser = await User.create({
      name: "Other Shopper",
      email: "other@shopszoo.test",
      password: "x".repeat(60),
      role: (await Role.findOne({ key: "customer" }))!._id,
    });

    await addWishlistItem(fx.userId, fx.inStockId);
    await addWishlistItem(otherUser._id.toString(), fx.inStockId);

    const mine = await listWishlist(fx.userId);
    const theirs = await listWishlist(otherUser._id.toString());
    expect(mine.items).toHaveLength(1);
    expect(theirs.items).toHaveLength(1);
    expect(theirs.items[0].product).toBe(fx.inStockId);

    // Removing one user's row leaves the other untouched.
    await removeWishlistItem(otherUser._id.toString(), fx.inStockId);
    expect((await listWishlist(fx.userId)).items).toHaveLength(1);

    await User.deleteOne({ _id: otherUser._id });
  });
});

/* ------------------------------------------------------------------ */
/* Product deletion purge                                              */
/* ------------------------------------------------------------------ */

describe("purgeProductFromCarts", () => {
  it("removes a deleted product from every cart", async () => {
    const guestContext = await guest(GUEST_A, false);
    await addItem(guestContext, fx.inStockId, 2);
    await addItem(guestContext, fx.lowStockId, 1);

    const userContext = await signedIn();
    await addItem(userContext, fx.inStockId, 1);
    await addItem(userContext, fx.lowStockId, 2);

    await purgeProductFromCarts(fx.inStockId);

    const guestView = await getCart(guestContext);
    expect(guestView.items.map((item) => item.product)).toEqual([fx.lowStockId]);

    const userView = await getCart(userContext);
    expect(userView.items.map((item) => item.product)).toEqual([fx.lowStockId]);
    expect(userView.items[0].qty).toBe(2); // untouched by the purge

    // Purging something nobody has is a silent no-op.
    await expect(
      purgeProductFromCarts(new mongoose.Types.ObjectId().toString()),
    ).resolves.toBeUndefined();
  });
});

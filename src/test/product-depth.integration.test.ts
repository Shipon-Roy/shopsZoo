import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { ApiError, BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { buildProductFilter } from "@/lib/catalog/filter";
import { deriveFromVariants } from "@/lib/catalog/variants";
import { seoDescriptionFor, seoTitleFor } from "@/lib/catalog/seo";
import { getStockState } from "@/lib/utils/format";
import { defaultProductQuery, parseProductQuery } from "@/lib/validations/catalog.schema";
import {
  createCategorySchema,
  createProductSchema,
  updateCategorySchema,
  updateProductSchema,
} from "@/lib/validations/admin.schema";
import { createOrderSchema } from "@/lib/validations/order.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Brand } from "@/models/Brand";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Counter } from "@/models/Counter";
import { Notification } from "@/models/Notification";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { ProductVersion } from "@/models/ProductVersion";
import { TaxonomyImage } from "@/models/TaxonomyImage";
import {
  createProduct,
  getProductAdmin,
  updateProduct,
} from "@/services/product-admin.service";
import {
  getBestSellers,
  getProductBySlug,
  listProducts,
} from "@/services/products.service";
import { addItem, getCart, type CartContext } from "@/services/cart.service";
import { cancelOrder, placeOrder } from "@/services/orders.service";
import {
  createCategory,
  deleteCategory,
  updateCategory,
} from "@/services/categories.service";
import {
  getBrandBySlug,
  getCategoryPage,
  getCategorySubtreeIds,
} from "@/services/catalog.service";
import {
  deleteTaxonomyImage,
  getTaxonomyImage,
  listTaxonomyImages,
  setTaxonomyImage,
} from "@/services/taxonomy-images.service";
import { listProductVersions } from "@/services/product-versions.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 13 integration tests: product depth.
 *
 * Covers the five features this phase added, end to end against a real
 * MongoDB:
 *
 *  - **variants**: label-based options with derived product-level
 *    money/stock, stable ids across saves, replacement semantics,
 *    cart line identity `(product, variant)`, per-option stock pools on
 *    placement / rollback / restock, and the option snapshots on the
 *    order;
 *  - **SEO + low-stock threshold**: persisted, exposed to the storefront
 *    and cleared by an empty block;
 *  - **category hierarchy**: parent assignment, cycle rejection, child
 *    blocked deletes, subtree reads;
 *  - **taxonomy images**: validation, replace-in-place, delete;
 *  - **best sellers**: `soldCount > 0`, published only, ranked.
 *
 * Only the collections this suite touches are wiped — never other
 * suites' data.
 */

let mongod: MongoMemoryServer | null = null;

const actor: AuthContext = {
  id: new mongoose.Types.ObjectId().toString(),
  name: "Phase 13 Tester",
  email: "phase13@shopszoo.test",
  role: "super_admin",
  permissions: [],
  isBlocked: false,
};

interface Fixtures {
  rootId: string;
  childId: string;
  grandId: string;
  brandId: string;
}

let fx: Fixtures;

let seq = 0;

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

function contextFor(ownerKey: string): CartContext {
  return {
    owner: { kind: "user", key: ownerKey },
    guestKey: null,
    minted: false,
    merged: false,
  };
}

/** Puts `qty` of a product (optionally a variant) into a user's cart. */
async function fillCart(
  lines: { product: string; variant?: string; qty: number }[],
  ownerKey = actor.id,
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
    shippingAddress: {
      fullName: "Rahim Uddin",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
      district: "Dhaka",
      country: "Bangladesh",
    },
    ...overrides,
  });
}

/** A published product with options; returns the doc ids the tests use. */
async function makeVariantProduct(
  variants: { label: string; price: number; stock: number; sku?: string; isActive?: boolean }[],
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; variantIds: Record<string, string> }> {
  seq += 1;
  // Mirror the service's derivation so the fixture looks exactly like a
  // product saved through `createProduct` (rollup price/stock).
  const normalised = variants.map((variant) => ({
    ...variant,
    isActive: variant.isActive ?? true,
  }));
  const derived = deriveFromVariants(normalised);
  const doc = await Product.create({
    name: `Depth Gadget ${seq}`,
    slug: `depth-gadget-${seq}`,
    description: "Fixture for the Phase 13 suite",
    category: fx.rootId,
    price: derived?.price ?? 0,
    stock: derived?.stock ?? 0,
    status: "published",
    variants,
    ...overrides,
  });

  const variantIds: Record<string, string> = {};
  for (const variant of doc.variants) {
    variantIds[variant.label] = variant._id.toString();
  }
  return { id: doc._id.toString(), variantIds };
}

/**
 * Minimal PNG: signature + IHDR chunk carrying the size (same layout as
 * the one in `admin-catalog.integration.test.ts` — the full byte format
 * is unit tested in `src/lib/utils/image.test.ts`).
 */
function makePng(width = 64, height = 64): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write("IHDR", 12, "latin1");
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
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
    ActivityLog.deleteMany({}),
    Brand.deleteMany({}),
    Cart.deleteMany({}),
    Category.deleteMany({}),
    Counter.deleteMany({}),
    Notification.deleteMany({}),
    Order.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    ProductVersion.deleteMany({}),
    TaxonomyImage.deleteMany({}),
  ]);

  await Promise.all([Cart.init(), Order.init(), Product.init(), TaxonomyImage.init()]);

  const root = await Category.create({
    name: "Electronics",
    slug: "electronics",
    sortOrder: 1,
  });
  const child = await Category.create({
    name: "Phones",
    slug: "phones",
    parent: root._id,
    sortOrder: 1,
  });
  const grand = await Category.create({
    name: "Android",
    slug: "android",
    parent: child._id,
    sortOrder: 1,
  });
  const brand = await Brand.create({ name: "Acme", slug: "acme" });

  fx = {
    rootId: root._id.toString(),
    childId: child._id.toString(),
    grandId: grand._id.toString(),
    brandId: brand._id.toString(),
  };
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

/* ------------------------------------------------------------------ */
/* Pure helpers (unit assertions next to their integration coverage)   */
/* ------------------------------------------------------------------ */

describe("variant + SEO helpers", () => {
  it("derives money/stock from the active options only", () => {
    expect(deriveFromVariants([])).toBeNull();
    expect(
      deriveFromVariants([
        { price: 100, compareAtPrice: 150, stock: 3, isActive: true },
        { price: 120, stock: 5, isActive: true },
        { price: 90, stock: 7, isActive: false },
      ]),
    ).toEqual({ price: 100, stock: 8, compareAtPrice: 150 });
  });

  it("keeps a meaningful price when every option is paused", () => {
    expect(
      deriveFromVariants([
        { price: 120, stock: 0, isActive: false },
        { price: 90, stock: 0, isActive: false },
      ]),
    ).toEqual({ price: 90, stock: 0 });
  });

  it("drops a compare-at that no longer beats the derived price", () => {
    expect(
      deriveFromVariants([
        { price: 100, compareAtPrice: 90, stock: 1, isActive: true },
      ]),
    ).toEqual({ price: 100, stock: 1 });
  });

  it("falls back to name/description when no SEO block exists", () => {
    expect(seoTitleFor(undefined, "Origin Product")).toBe("Origin Product");
    expect(seoTitleFor({ title: "Custom" }, "Origin Product")).toBe("Custom");
    expect(seoDescriptionFor(undefined, "x".repeat(200)).length).toBe(160);
    expect(seoDescriptionFor({ description: "Short" }, "long fallback")).toBe("Short");
  });

  it("honours a per-product low-stock threshold", () => {
    expect(getStockState(3, 3).lowStock).toBe(true);
    expect(getStockState(10, 3).lowStock).toBe(false);
    expect(getStockState(0, 3).label).toBe("Out of stock");
    // The default of 5 is unchanged for callers that pass nothing.
    expect(getStockState(5).lowStock).toBe(true);
  });

  it("matches a subtree of category ids with $in and a single id with ==", () => {
    const parsed = parseProductQuery({});
    const query = parsed.success ? parsed.data : defaultProductQuery();

    expect(buildProductFilter(query, { categoryId: "c1" })).toMatchObject({
      category: "c1",
    });
    expect(buildProductFilter(query, { categoryId: ["c1", "c2", "c3"] })).toMatchObject({
      category: { $in: ["c1", "c2", "c3"] },
    });
    expect(buildProductFilter(defaultProductQuery(), {})).not.toHaveProperty("category");
  });
});

/* ------------------------------------------------------------------ */
/* Variants: admin write side                                          */
/* ------------------------------------------------------------------ */

describe("product variants (admin)", () => {
  it("derives price/stock/compare-at from the options on create", async () => {
    const created = await createProduct(
      createProductSchema.parse({
        name: "Variant Jacket",
        slug: "variant-jacket",
        description: "A jacket with sizes",
        category: fx.rootId,
        price: 999, // ignored — the options own the money
        stock: 999, // ignored — the options own the stock
        status: "published",
        variants: [
          { label: "Small", price: 100, compareAtPrice: 150, stock: 3, isActive: true },
          { label: "Large", price: 120, stock: 5, isActive: true },
          { label: "Display", price: 90, stock: 7, isActive: false },
        ],
      }),
      actor,
    );

    expect(created.price).toBe(100);
    expect(created.stock).toBe(8);
    expect(created.compareAtPrice).toBe(150);
    expect(created.variants).toHaveLength(3);
    expect(created.lowStockThreshold).toBe(5);

    // The storefront only ever sells active options.
    const store = await getProductBySlug("variant-jacket");
    expect(store).not.toBeNull();
    expect(store!.variants.map((variant) => variant.label)).toEqual(["Small", "Large"]);
    expect(store!.variants.every((variant) => variant.isActive)).toBe(true);
  });

  it("rejects duplicate labels and a per-option compare-at at/below price", async () => {
    const base = {
      name: "Bad Options",
      description: "Schema only",
      category: fx.rootId,
      price: 100,
      stock: 1,
    };

    expect(() =>
      createProductSchema.parse({
        ...base,
        variants: [
          { label: "Same", price: 100, stock: 1 },
          { label: "same", price: 90, stock: 1 },
        ],
      }),
    ).toThrow(/unique/i);

    expect(() =>
      createProductSchema.parse({
        ...base,
        variants: [{ label: "A", price: 100, compareAtPrice: 100, stock: 1 }],
      }),
    ).toThrow(/higher than/i);

    // The classic single-SKU rule still fires when there are no options…
    expect(() =>
      createProductSchema.parse({ ...base, compareAtPrice: 100 }),
    ).toThrow(/higher than/i);

    // …but a variant product's own price/stock are derived, so the
    // product-level compare-at cross-check is skipped.
    expect(() =>
      createProductSchema.parse({
        ...base,
        compareAtPrice: 100,
        variants: [{ label: "A", price: 100, stock: 1 }],
      }),
    ).not.toThrow();
  });

  it("replaces the option list on update, keeping surviving ids stable", async () => {
    const { id, variantIds } = await makeVariantProduct([
      { label: "Small", price: 100, stock: 3 },
      { label: "Large", price: 120, stock: 5 },
    ]);

    const updated = await updateProduct(
      id,
      updateProductSchema.parse({
        variants: [
          {
            id: variantIds.Small,
            label: "Small",
            price: 90,
            stock: 2,
            isActive: true,
          },
        ],
      }),
      actor,
    );

    expect(updated.variants).toHaveLength(1);
    // The surviving option keeps its id — cart lines still point at it.
    expect(updated.variants[0].id).toBe(variantIds.Small);
    expect(updated.price).toBe(90);
    expect(updated.stock).toBe(2);
    // No option declares a compare-at any more → the stale one is gone.
    expect(updated.compareAtPrice).toBeUndefined();
  });

  it("writes no `variants` changed-field when the list is untouched", async () => {
    const { id } = await makeVariantProduct([
      { label: "One", price: 50, stock: 2 },
      { label: "Two", price: 60, stock: 3 },
    ]);

    const before = await getProductAdmin(id);
    const sameList = before!.variants.map((variant) => ({
      id: variant.id,
      label: variant.label,
      sku: variant.sku,
      price: variant.price,
      compareAtPrice: variant.compareAtPrice,
      stock: variant.stock,
      isActive: variant.isActive,
    }));

    await updateProduct(
      id,
      updateProductSchema.parse({ name: "Renamed Gadget", variants: sameList }),
      actor,
    );

    const { items } = await listProductVersions(id, { page: 1, limit: 10 });
    const row = items.find((item) => item.changeType === "updated");
    expect(row).toBeDefined();
    expect(row!.changedFields).toContain("name");
    expect(row!.changedFields).not.toContain("variants");

    // Changing an option, by contrast, is a real variant change *and*
    // re-derives the product's own stock.
    const changed = sameList.map((variant, index) =>
      index === 0 ? { ...variant, stock: variant.stock + 4 } : variant,
    );
    await updateProduct(
      id,
      updateProductSchema.parse({ variants: changed }),
      actor,
    );

    const after = await getProductAdmin(id);
    expect(after!.stock).toBe(9); // (2 + 4) + 3
    const { items: rows } = await listProductVersions(id, { page: 1, limit: 10 });
    const variantRow = rows.find(
      (item) => item.changeType === "updated" && item.changedFields.includes("variants"),
    );
    expect(variantRow).toBeDefined();
    expect(variantRow!.changedFields).toContain("stock");
  });

  it("returns to single-SKU mode when the list is cleared", async () => {
    const { id } = await makeVariantProduct([
      { label: "Solo", price: 75, stock: 4 },
    ]);

    const updated = await updateProduct(
      id,
      updateProductSchema.parse({ variants: [], price: 250, stock: 250 }),
      actor,
    );

    expect(updated.variants).toHaveLength(0);
    expect(updated.price).toBe(250);
    expect(updated.stock).toBe(250);
  });
});

/* ------------------------------------------------------------------ */
/* Variants: cart                                                      */
/* ------------------------------------------------------------------ */

describe("variant cart lines", () => {
  it("keeps one line per (product, option) and hydrates price/stock/label", async () => {
    const { id, variantIds } = await makeVariantProduct([
      { label: "Red", price: 120, stock: 5 },
      { label: "Blue", price: 110, stock: 6 },
    ]);
    const ctx = contextFor(new mongoose.Types.ObjectId().toString());

    await addItem(ctx, id, 1, variantIds.Red);
    await addItem(ctx, id, 2, variantIds.Blue);
    await addItem(ctx, id, 3, variantIds.Red); // same option → same line
    await addItem(ctx, id, 4); // plain line → a third row

    const view = await getCart(ctx);
    expect(view.items).toHaveLength(3);

    const red = view.items.find((line) => line.variantId === variantIds.Red)!;
    const blue = view.items.find((line) => line.variantId === variantIds.Blue)!;
    const plain = view.items.find((line) => line.variantId === undefined)!;

    expect(red.qty).toBe(4);
    expect(red.price).toBe(120);
    expect(red.variantLabel).toBe("Red");
    expect(red.stock).toBe(5);
    expect(blue.qty).toBe(2);
    expect(blue.price).toBe(110);
    expect(plain.qty).toBe(4);
    expect(plain.price).toBe(110); // product-level price = cheapest option
  });

  it("rejects an option id that is not on the product", async () => {
    const { id } = await makeVariantProduct([
      { label: "Only", price: 10, stock: 1 },
    ]);
    const ctx = contextFor(new mongoose.Types.ObjectId().toString());

    const error = await rejection(
      addItem(ctx, id, 1, new mongoose.Types.ObjectId().toString()),
    );
    expect(error).toBeInstanceOf(BadRequestError);
    expect(error.message).toMatch(/no longer available/i);
  });

  it("marks a line unavailable when its option is deactivated", async () => {
    const { id, variantIds } = await makeVariantProduct([
      { label: "Paused", price: 40, stock: 3 },
      { label: "Live", price: 45, stock: 3 },
    ]);
    const ctx = contextFor(new mongoose.Types.ObjectId().toString());
    await addItem(ctx, id, 1, variantIds.Paused);

    await Product.updateOne(
      { _id: id, "variants._id": variantIds.Paused },
      { $set: { "variants.$.isActive": false } },
    );

    const view = await getCart(ctx);
    const line = view.items.find((item) => item.variantId === variantIds.Paused)!;
    expect(line.available).toBe(false);
    expect(line.variantLabel).toBe("Paused"); // still shown, just not billable
    expect(view.totals).toBeDefined();
  });
});

/* ------------------------------------------------------------------ */
/* Variants: order placement                                           */
/* ------------------------------------------------------------------ */

describe("variant orders", () => {
  it("decrements both stock pools and snapshots the option", async () => {
    const { id, variantIds } = await makeVariantProduct([
      { label: "Amber", price: 500, stock: 4, sku: "MUG-A" },
      { label: "Cobalt", price: 600, stock: 6 },
    ]);

    await fillCart([{ product: id, variant: variantIds.Amber, qty: 2 }]);
    const order = await placeOrder(actor, orderInput());

    expect(order.items).toHaveLength(1);
    expect(order.items[0].variantLabel).toBe("Amber");
    expect(order.items[0].price).toBe(500);
    expect(order.items[0].sku).toBe("MUG-A");
    expect(order.subtotal).toBe(1000);
    expect(order.total).toBeGreaterThan(0);

    const fresh = await Product.findById(id).lean();
    const amber = fresh!.variants.find((variant) => variant._id.equals(variantIds.Amber))!;
    expect(amber.stock).toBe(2); // the option's own pool
    expect(fresh!.stock).toBe(8); // 10 − 2
    expect(fresh!.soldCount).toBe(2);
  });

  it("guards stock against the option's pool, not the product rollup", async () => {
    const { id, variantIds } = await makeVariantProduct([
      { label: "Scarce", price: 100, stock: 1 },
      { label: "Plenty", price: 100, stock: 10 },
    ]);

    // The rollup (11) could cover qty 2 — the option (1) cannot.
    await fillCart([{ product: id, variant: variantIds.Scarce, qty: 2 }]);
    const error = await rejection(placeOrder(actor, orderInput()));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.message).toMatch(/Not enough stock/i);

    const fresh = await Product.findById(id).lean();
    expect(fresh!.stock).toBe(11); // nothing was decremented
    expect(fresh!.soldCount).toBe(0);
  });

  it("skips a line whose option was deactivated while it sat in the cart", async () => {
    const { id, variantIds } = await makeVariantProduct([
      { label: "Gone", price: 30, stock: 5 },
    ]);

    await fillCart([{ product: id, variant: variantIds.Gone, qty: 1 }]);
    await Product.updateOne(
      { _id: id, "variants._id": variantIds.Gone },
      { $set: { "variants.$.isActive": false } },
    );

    const error = await rejection(placeOrder(actor, orderInput()));
    expect(error).toBeInstanceOf(BadRequestError);
    expect(error.message).toMatch(/None of the items/i);
  });

  it("restores both pools when the customer cancels", async () => {
    const { id, variantIds } = await makeVariantProduct([
      { label: "Amber", price: 500, stock: 4 },
      { label: "Cobalt", price: 600, stock: 6 },
    ]);

    await fillCart([{ product: id, variant: variantIds.Amber, qty: 3 }]);
    const order = await placeOrder(actor, orderInput());

    const sold = await Product.findById(id).lean();
    expect(sold!.stock).toBe(7);
    expect(
      sold!.variants.find((variant) => variant._id.equals(variantIds.Amber))!.stock,
    ).toBe(1);

    await cancelOrder(actor, order.id);

    const restored = await Product.findById(id).lean();
    expect(restored!.stock).toBe(10);
    expect(restored!.soldCount).toBe(0);
    expect(
      restored!.variants.find((variant) => variant._id.equals(variantIds.Amber))!.stock,
    ).toBe(4);
  });
});

/* ------------------------------------------------------------------ */
/* Category hierarchy                                                  */
/* ------------------------------------------------------------------ */

describe("category hierarchy", () => {
  it("stores a parent and lists children on the category page", async () => {
    const created = await createCategory(
      createCategorySchema.parse({
        name: "Laptops",
        slug: "laptops",
        description: "",
        parent: fx.childId,
        isActive: true,
        sortOrder: 2,
      }),
      actor,
    );
    expect(created.parent).toBe(fx.childId);

    const page = await getCategoryPage("phones");
    expect(page).not.toBeNull();
    expect(page!.children.map((child) => child.slug)).toContain("laptops");
    expect(page!.category.parent).toBe(fx.rootId);

    // The created row is cleaned up so the subtree assertions below stay
    // deterministic.
    await deleteCategory(created.id, actor);
  });

  it("exposes a category with its whole subtree", async () => {
    const ids = await getCategorySubtreeIds(fx.rootId);
    expect(ids).toHaveLength(3);
    expect(ids).toEqual(
      expect.arrayContaining([fx.rootId, fx.childId, fx.grandId]),
    );

    // A leaf is just itself.
    expect(await getCategorySubtreeIds(fx.grandId)).toEqual([fx.grandId]);
  });

  it("rejects a move that would create a cycle", async () => {
    // Self-parent.
    const self = await rejection(
      updateCategory(fx.childId, updateCategorySchema.parse({ parent: fx.childId }), actor),
    );
    expect(self).toBeInstanceOf(BadRequestError);
    expect(self.message).toMatch(/own parent/i);

    // Root → its own grandchild (the walk up from the proposed parent
    // reaches the category being moved).
    const down = await rejection(
      updateCategory(fx.rootId, updateCategorySchema.parse({ parent: fx.grandId }), actor),
    );
    expect(down).toBeInstanceOf(BadRequestError);
    expect(down.message).toMatch(/own ancestor/i);

    // A dangling parent id never becomes a silent orphan.
    const missing = await rejection(
      updateCategory(
        fx.rootId,
        updateCategorySchema.parse({ parent: new mongoose.Types.ObjectId().toString() }),
        actor,
      ),
    );
    expect(missing).toBeInstanceOf(BadRequestError);
    expect(missing.message).toMatch(/not found/i);

    // Nothing moved.
    const root = await getCategoryPage("electronics");
    expect(root!.category.parent).toBeNull();
    expect(root!.children.map((child) => child.slug)).toContain("phones");
    expect((await getCategoryPage("android"))!.category.parent).toBe(fx.childId);
  });

  it("refuses to delete a category that still has children", async () => {
    const error = await rejection(deleteCategory(fx.childId, actor));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.message).toMatch(/subcategor/i);

    // The row is still there.
    const page = await getCategoryPage("phones");
    expect(page).not.toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Taxonomy images                                                     */
/* ------------------------------------------------------------------ */

describe("category cover / brand logo", () => {
  it("uploads, replaces, lists and serves the bytes", async () => {
    const png = makePng(64, 48);
    const image = await setTaxonomyImage(
      "category",
      fx.rootId,
      "Electronics",
      { buffer: png, fileName: "cover.png", mimeType: "image/png", alt: null },
      actor,
    );

    expect(image.url).toBe(`/api/taxonomy-images/category/${image.id}`);
    expect(image.width).toBe(64);
    expect(image.height).toBe(48);

    const row = await getTaxonomyImage("category", image.id);
    expect(row).not.toBeNull();
    // `sizeBytes` is written from the same buffer that was stored, so a
    // match proves the right payload was persisted (the binary itself is
    // a driver Binary whose `length` is a method, not a property).
    expect(row!.sizeBytes).toBe(png.length);
    expect(row!.data).toBeTruthy();
    expect(row!.owner.toString()).toBe(fx.rootId);

    // A second upload replaces the row instead of adding a second one.
    const bigger = makePng(100, 50);
    const replaced = await setTaxonomyImage(
      "category",
      fx.rootId,
      "Electronics",
      { buffer: bigger, fileName: "cover.png", mimeType: "image/png", alt: "Cover" },
      actor,
    );
    expect(replaced.id).toBe(image.id);
    expect(replaced.alt).toBe("Cover");
    expect(await TaxonomyImage.countDocuments({ kind: "category", owner: fx.rootId })).toBe(1);

    const listed = await listTaxonomyImages("category", [fx.rootId]);
    expect(listed.get(fx.rootId)?.url).toBe(image.url);

    await deleteTaxonomyImage("category", fx.rootId, "Electronics", actor);
    expect(await TaxonomyImage.countDocuments({ kind: "category", owner: fx.rootId })).toBe(0);
    // Deleting again is a 404, not a silent success.
    const gone = await rejection(
      deleteTaxonomyImage("category", fx.rootId, "Electronics", actor),
    );
    expect(gone).toBeInstanceOf(NotFoundError);
  });

  it("rejects bytes that are not a real image", async () => {
    const error = await rejection(
      setTaxonomyImage(
        "category",
        fx.rootId,
        "Electronics",
        {
          buffer: Buffer.from("<html>definitely not an image</html>"),
          fileName: "cover.html",
          mimeType: "text/html",
          alt: null,
        },
        actor,
      ),
    );
    expect(error).toBeInstanceOf(BadRequestError);
    expect(await TaxonomyImage.countDocuments({ kind: "category", owner: fx.rootId })).toBe(0);
  });

  it("attaches the logo to the brand page read model", async () => {
    const png = makePng(48, 48);
    const logo = await setTaxonomyImage(
      "brand",
      fx.brandId,
      "Acme",
      { buffer: png, fileName: "logo.png", mimeType: "image/png", alt: "Acme logo" },
      actor,
    );

    const brand = await getBrandBySlug("acme");
    expect(brand).not.toBeNull();
    expect(brand!.imageUrl).toBe(logo.url);

    await deleteTaxonomyImage("brand", fx.brandId, "Acme", actor);
    const after = await getBrandBySlug("acme");
    expect(after!.imageUrl).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* Best sellers, SEO, threshold                                        */
/* ------------------------------------------------------------------ */

describe("storefront depth", () => {
  it("ranks published products with sales and hides the rest", async () => {
    await Product.create([
      {
        name: "Best Seller A",
        slug: "best-seller-a",
        description: "Top",
        category: fx.rootId,
        price: 10,
        stock: 5,
        status: "published",
        soldCount: 12,
      },
      {
        name: "Best Seller B",
        slug: "best-seller-b",
        description: "Second",
        category: fx.rootId,
        price: 10,
        stock: 5,
        status: "published",
        soldCount: 3,
      },
      {
        name: "Never Sold",
        slug: "never-sold",
        description: "Zero",
        category: fx.rootId,
        price: 10,
        stock: 5,
        status: "published",
        soldCount: 0,
      },
      {
        name: "Hidden Star",
        slug: "hidden-star",
        description: "Draft",
        category: fx.rootId,
        price: 10,
        stock: 5,
        status: "draft",
        soldCount: 999,
      },
    ]);

    const rail = await getBestSellers(8);
    const slugs = rail.map((product) => product.slug);

    expect(slugs[0]).toBe("best-seller-a");
    expect(slugs[1]).toBe("best-seller-b");
    expect(slugs).not.toContain("never-sold");
    expect(slugs).not.toContain("hidden-star");
  });

  it("persists SEO overrides and the per-product low-stock threshold", async () => {
    const created = await createProduct(
      createProductSchema.parse({
        name: "Seo Watch",
        slug: "seo-watch",
        description: "A very fine watch",
        category: fx.rootId,
        price: 500,
        stock: 2,
        status: "published",
        seo: { title: "Buy Seo Watch online", description: "The best watch in town" },
        lowStockThreshold: 2,
      }),
      actor,
    );

    expect(created.seo).toEqual({
      title: "Buy Seo Watch online",
      description: "The best watch in town",
    });
    expect(created.lowStockThreshold).toBe(2);

    const store = await getProductBySlug("seo-watch");
    expect(store!.seo?.title).toBe("Buy Seo Watch online");
    expect(store!.lowStockThreshold).toBe(2);
    expect(seoTitleFor(store!.seo, store!.name)).toBe("Buy Seo Watch online");
    expect(seoDescriptionFor(store!.seo, store!.description)).toBe("The best watch in town");

    // An emptied block clears the stored overrides instead of leaving
    // stale meta text behind.
    const cleared = await updateProduct(
      created.id,
      updateProductSchema.parse({ seo: { title: "", description: "" }, lowStockThreshold: 5 }),
      actor,
    );
    expect(cleared.seo).toBeUndefined();
    expect(cleared.lowStockThreshold).toBe(5);
  });

  it("lists a category's whole subtree through listProducts", async () => {
    seq += 1;
    await Product.create({
      name: `Grandchild Gadget ${seq}`,
      slug: `grandchild-gadget-${seq}`,
      description: "Lives under Electronics › Phones › Android",
      category: fx.grandId,
      price: 777,
      stock: 1,
      status: "published",
    });

    const subtreeIds = await getCategorySubtreeIds(fx.rootId);
    const parsed = parseProductQuery({ category: "electronics" });
    const query = parsed.success ? parsed.data : defaultProductQuery();

    const listing = await listProducts(query, { categoryIds: subtreeIds });
    const slugs = listing.items.map((item) => item.slug);

    expect(slugs).toContain(`grandchild-gadget-${seq}`);
    expect(listing.meta.total).toBeGreaterThanOrEqual(1);
  });
});

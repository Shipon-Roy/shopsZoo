import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { ApiError } from "@/lib/errors/api-error";
import { ActivityLog } from "@/models/ActivityLog";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import {
  createBrandSchema,
  createCategorySchema,
  createProductSchema,
  parseAdminProductQuery,
  parseTaxonomyQuery,
  updateBrandSchema,
  updateCategorySchema,
  updateImageSchema,
  updateProductSchema,
} from "@/lib/validations/admin.schema";
import {
  createBrand,
  deleteBrand,
  getBrandAdmin,
  listBrandsAdmin,
  updateBrand,
} from "@/services/brands.service";
import {
  createCategory,
  deleteCategory,
  getCategoryAdmin,
  listCategoriesAdmin,
  updateCategory,
} from "@/services/categories.service";
import {
  addProductImage,
  createProduct,
  deleteProduct,
  getProductAdmin,
  listProductsAdmin,
  loadProductFormOptions,
  removeProductImage,
  setProductStatus,
  updateProduct,
  updateProductImage,
} from "@/services/product-admin.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Phase 4 integration tests against a real MongoDB instance.
 *
 * Covers the dashboard write model end-to-end: taxonomy CRUD (slug
 * conflicts, reference-checked deletes), product lifecycle (derived vs
 * explicit slugs, SKU conflicts, status changes), image uploads (magic
 * bytes, the 8-image cap) and the audit trail every mutation writes.
 *
 * The five collections this suite touches are wiped in `beforeAll`; other
 * suites' data is never touched. Vitest runs test files sequentially
 * (see vitest.config.ts) precisely because these suites share one test
 * database when `TEST_MONGODB_URI` is set.
 */
let mongod: MongoMemoryServer | null = null;

const actor: AuthContext = {
  id: new mongoose.Types.ObjectId().toString(),
  name: "Phase 4 Tester",
  email: "phase4@shopszoo.test",
  role: "super_admin",
  permissions: [],
  isBlocked: false,
};

interface Fixtures {
  categoryId: string;
  brandId: string;
}

let fx: Fixtures;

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

/**
 * Minimal PNG: signature + IHDR chunk carrying the size. The full byte
 * layout of every supported format is documented (and unit tested) in
 * `src/lib/utils/image.test.ts`.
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
    Category.deleteMany({}),
    Brand.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);

  // The slug/SKU conflict tests depend on the unique indexes existing.
  await Promise.all([Category.init(), Brand.init(), Product.init(), ProductImage.init()]);

  const [category, brand] = await Promise.all([
    Category.create({ name: "Gadgets", slug: "gadgets", sortOrder: 1 }),
    Brand.create({ name: "Acme", slug: "acme" }),
  ]);

  fx = {
    categoryId: category._id.toString(),
    brandId: brand._id.toString(),
  };
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

/* ------------------------------------------------------------------ */
/* Categories                                                           */
/* ------------------------------------------------------------------ */

describe("categories.service", () => {
  let homeId: string;

  it("creates a category with a derived slug and default flags", async () => {
    const created = await createCategory(
      createCategorySchema.parse({ name: "Home Appliances" }),
      actor,
    );

    expect(created).toMatchObject({
      name: "Home Appliances",
      slug: "home-appliances",
      isActive: true,
      sortOrder: 0,
      productCount: 0,
      publishedCount: 0,
    });
    homeId = created.id;
  });

  it("records the creation in the audit trail", async () => {
    const log = await ActivityLog.findOne({
      module: "categories",
      action: "created",
      targetId: homeId,
    });

    expect(log).not.toBeNull();
    expect(String(log?.actor)).toBe(actor.id);
    expect(log?.actorRole).toBe("super_admin");
    expect(log?.targetModel).toBe("Category");
  });

  it("rejects a taken slug with 409, explicitly derived or not", async () => {
    const explicit = await rejection(
      createCategory(createCategorySchema.parse({ name: "Other", slug: "home-appliances" }), actor),
    );
    expect(explicit.statusCode).toBe(409);
    expect(explicit.message).toContain('slug "home-appliances" already exists');

    const derived = await rejection(
      createCategory(createCategorySchema.parse({ name: "Home Appliances" }), actor),
    );
    expect(derived.statusCode).toBe(409);
  });

  it("updates fields and records what changed", async () => {
    const updated = await updateCategory(
      homeId,
      updateCategorySchema.parse({ name: "Home & Kitchen", sortOrder: 5, isActive: false }),
      actor,
    );

    expect(updated).toMatchObject({
      name: "Home & Kitchen",
      slug: "home-appliances",
      sortOrder: 5,
      isActive: false,
    });

    const log = await ActivityLog.findOne({
      module: "categories",
      action: "updated",
      targetId: homeId,
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({
      fields: expect.arrayContaining(["name", "sortOrder", "isActive"]),
    });
  });

  it("counts total and published products per category", async () => {
    const category = await Category.create({ name: "Counted", slug: "counted" });
    const [published, draft] = await Promise.all([
      Product.create({
        name: "Counted Pub",
        slug: "counted-pub",
        description: "Published fixture.",
        category: category._id,
        price: 10,
        status: "published",
      }),
      Product.create({
        name: "Counted Draft",
        slug: "counted-draft",
        description: "Draft fixture.",
        category: category._id,
        price: 10,
      }),
    ]);

    const single = await getCategoryAdmin(category._id.toString());
    expect(single).toMatchObject({ productCount: 2, publishedCount: 1 });

    const { items } = await listCategoriesAdmin(parseTaxonomyQuery({ q: "counted" }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ productCount: 2, publishedCount: 1 });

    await Product.deleteMany({ _id: { $in: [published._id, draft._id] } });
    await Category.deleteOne({ _id: category._id });
  });

  it("filters the dashboard list by status and search term", async () => {
    await createCategory(createCategorySchema.parse({ name: "Zebra Active" }), actor);
    await createCategory(createCategorySchema.parse({ name: "Zebra Retired", isActive: false }), actor);

    const active = await listCategoriesAdmin(parseTaxonomyQuery({ q: "zebra", status: "active" }));
    expect(active.items.map((item) => item.slug)).toEqual(["zebra-active"]);

    const inactive = await listCategoriesAdmin(
      parseTaxonomyQuery({ q: "zebra", status: "inactive" }),
    );
    expect(inactive.items.map((item) => item.slug)).toEqual(["zebra-retired"]);

    const all = await listCategoriesAdmin(parseTaxonomyQuery({ q: "zebra" }));
    expect(all.meta.total).toBe(2);
  });

  it("blocks deletion while products reference the category", async () => {
    const category = await Category.create({ name: "Locked", slug: "locked" });
    const product = await Product.create({
      name: "Locked Item",
      slug: "locked-item",
      description: "Reference fixture.",
      category: category._id,
      price: 5,
    });

    const error = await rejection(deleteCategory(category._id.toString(), actor));
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("still use this category");

    // Deactivating is the supported way to retire a referenced category.
    const deactivated = await updateCategory(
      category._id.toString(),
      updateCategorySchema.parse({ isActive: false }),
      actor,
    );
    expect(deactivated.isActive).toBe(false);

    await Product.deleteOne({ _id: product._id });
    await Category.deleteOne({ _id: category._id });
  });

  it("deletes an unreferenced category and 404s afterwards", async () => {
    const category = await createCategory(createCategorySchema.parse({ name: "Temporary" }), actor);

    await expect(deleteCategory(category.id, actor)).resolves.toEqual({ deleted: true });
    expect(await getCategoryAdmin(category.id)).toBeNull();

    const gone = await rejection(deleteCategory(category.id, actor));
    expect(gone.statusCode).toBe(404);

    const updateGone = await rejection(
      updateCategory(category.id, updateCategorySchema.parse({ name: "Ghost" }), actor),
    );
    expect(updateGone.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Brands                                                               */
/* ------------------------------------------------------------------ */

describe("brands.service", () => {
  let acmePlusId: string;

  it("creates a brand with a derived slug", async () => {
    const created = await createBrand(createBrandSchema.parse({ name: "Acme Plus" }), actor);

    expect(created).toMatchObject({
      name: "Acme Plus",
      slug: "acme-plus",
      isActive: true,
      productCount: 0,
      publishedCount: 0,
    });
    acmePlusId = created.id;
  });

  it("rejects a taken slug with 409, explicitly derived or not", async () => {
    const explicit = await rejection(
      createBrand(createBrandSchema.parse({ name: "Dup", slug: "acme-plus" }), actor),
    );
    expect(explicit.statusCode).toBe(409);
    expect(explicit.message).toContain('slug "acme-plus" already exists');

    const derived = await rejection(createBrand(createBrandSchema.parse({ name: "Acme Plus" }), actor));
    expect(derived.statusCode).toBe(409);
  });

  it("updates a brand and records the change", async () => {
    const updated = await updateBrand(
      acmePlusId,
      updateBrandSchema.parse({ name: "Acme Premium", isActive: false }),
      actor,
    );

    expect(updated).toMatchObject({
      name: "Acme Premium",
      slug: "acme-plus",
      isActive: false,
    });

    const log = await ActivityLog.findOne({
      module: "brands",
      action: "updated",
      targetId: acmePlusId,
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({ fields: expect.arrayContaining(["name", "isActive"]) });
  });

  it("counts total and published products per brand", async () => {
    const [brand, category] = await Promise.all([
      Brand.create({ name: "Counted Brand", slug: "counted-brand" }),
      Category.create({ name: "Brand Sink", slug: "brand-sink" }),
    ]);

    await Promise.all([
      Product.create({
        name: "Brand Pub",
        slug: "brand-pub",
        description: "Published fixture.",
        category: category._id,
        brand: brand._id,
        price: 10,
        status: "published",
      }),
      Product.create({
        name: "Brand Draft",
        slug: "brand-draft",
        description: "Draft fixture.",
        category: category._id,
        brand: brand._id,
        price: 10,
      }),
    ]);

    const dto = await getBrandAdmin(brand._id.toString());
    expect(dto).toMatchObject({ productCount: 2, publishedCount: 1 });

    const { items } = await listBrandsAdmin(parseTaxonomyQuery({ q: "counted-brand" }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ productCount: 2, publishedCount: 1 });

    await Product.deleteMany({ brand: brand._id });
    await Promise.all([Brand.deleteOne({ _id: brand._id }), Category.deleteOne({ _id: category._id })]);
  });

  it("blocks deletion while products reference the brand", async () => {
    const [brand, category] = await Promise.all([
      Brand.create({ name: "Locked Brand", slug: "locked-brand" }),
      Category.create({ name: "Locked Sink", slug: "locked-sink" }),
    ]);
    const product = await Product.create({
      name: "Branded Item",
      slug: "branded-item",
      description: "Reference fixture.",
      category: category._id,
      brand: brand._id,
      price: 5,
    });

    const error = await rejection(deleteBrand(brand._id.toString(), actor));
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("still use this brand");

    await Product.deleteOne({ _id: product._id });
    await Promise.all([Brand.deleteOne({ _id: brand._id }), Category.deleteOne({ _id: category._id })]);
  });

  it("deletes an unreferenced brand and 404s afterwards", async () => {
    const brand = await createBrand(createBrandSchema.parse({ name: "Disposable" }), actor);

    await expect(deleteBrand(brand.id, actor)).resolves.toEqual({ deleted: true });
    expect(await getBrandAdmin(brand.id)).toBeNull();

    const gone = await rejection(deleteBrand(brand.id, actor));
    expect(gone.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Products                                                             */
/* ------------------------------------------------------------------ */

describe("product-admin.service", () => {
  let zebraId: string;
  let zebra2Id: string;

  it("creates a draft with a derived slug, defaults and hydrated relations", async () => {
    const product = await createProduct(
      createProductSchema.parse({
        name: "Zebra Phone",
        description: "A phone used by the Phase 4 suite.",
        category: fx.categoryId,
        brand: fx.brandId,
        sku: "ZB-001",
        price: 1000,
        tags: ["phone"],
      }),
      actor,
    );

    expect(product).toMatchObject({
      name: "Zebra Phone",
      slug: "zebra-phone",
      status: "draft",
      stock: 0,
      isFeatured: false,
      soldCount: 0,
      tags: ["phone"],
      category: { id: fx.categoryId, name: "Gadgets", slug: "gadgets" },
      brand: { id: fx.brandId, name: "Acme", slug: "acme" },
    });
    zebraId = product.id;
  });

  it("uniquifies a derived slug instead of failing", async () => {
    const second = await createProduct(
      createProductSchema.parse({
        name: "Zebra Phone",
        description: "A second product with the same name.",
        category: fx.categoryId,
        price: 100,
      }),
      actor,
    );

    expect(second.slug).toBe("zebra-phone-2");
    zebra2Id = second.id;
  });

  it("rejects an explicit slug that is already taken (409)", async () => {
    const error = await rejection(
      createProduct(
        createProductSchema.parse({
          name: "Zebra Clone",
          description: "Would collide.",
          category: fx.categoryId,
          price: 100,
          slug: "zebra-phone",
        }),
        actor,
      ),
    );

    expect(error.statusCode).toBe(409);
    expect(error.message).toContain('slug "zebra-phone" already exists');
  });

  it("rejects a duplicate SKU (409)", async () => {
    const error = await rejection(
      createProduct(
        createProductSchema.parse({
          name: "Zebra SKU Twin",
          description: "Same SKU, different product.",
          category: fx.categoryId,
          price: 100,
          sku: "ZB-001",
        }),
        actor,
      ),
    );

    expect(error.statusCode).toBe(409);
    expect(error.message).toContain('SKU "ZB-001" already exists');
  });

  it("rejects an unknown category or brand (400)", async () => {
    const missingCategory = await rejection(
      createProduct(
        createProductSchema.parse({
          name: "Ghost Product",
          description: "No category.",
          category: new mongoose.Types.ObjectId().toString(),
          price: 10,
        }),
        actor,
      ),
    );
    expect(missingCategory.statusCode).toBe(400);
    expect(missingCategory.message).toContain("category does not exist");

    const missingBrand = await rejection(
      createProduct(
        createProductSchema.parse({
          name: "Ghost Product",
          description: "No brand.",
          category: fx.categoryId,
          brand: new mongoose.Types.ObjectId().toString(),
          price: 10,
        }),
        actor,
      ),
    );
    expect(missingBrand.statusCode).toBe(400);
    expect(missingBrand.message).toContain("brand does not exist");
  });

  it("applies partial updates and clears optional fields", async () => {
    const updated = await updateProduct(
      zebraId,
      updateProductSchema.parse({
        price: 1400,
        stock: 25,
        tags: ["phone", "5g"],
        clearSku: true,
      }),
      actor,
    );

    expect(updated).toMatchObject({
      price: 1400,
      stock: 25,
      tags: ["phone", "5g"],
      sku: undefined,
    });
    expect(updated.updatedAt).toBeInstanceOf(Date);
  });

  it("enforces the compare-at price against the final values (400)", async () => {
    await updateProduct(zebraId, updateProductSchema.parse({ compareAtPrice: 2000 }), actor);

    // Lowering the price below the stored compare-at price must fail even
    // though this payload does not carry `compareAtPrice` itself.
    const error = await rejection(
      updateProduct(zebraId, updateProductSchema.parse({ price: 2500 }), actor),
    );
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("Compare-at price must be higher");

    const cleared = await updateProduct(
      zebraId,
      updateProductSchema.parse({ clearCompareAtPrice: true }),
      actor,
    );
    expect(cleared.compareAtPrice).toBeUndefined();
  });

  it("rejects an update that would take a slug owned by another product (409)", async () => {
    const error = await rejection(
      updateProduct(zebraId, updateProductSchema.parse({ slug: "zebra-phone-2" }), actor),
    );
    expect(error.statusCode).toBe(409);
  });

  it("answers 404 for an unknown product", async () => {
    const missingId = new mongoose.Types.ObjectId().toString();

    const error = await rejection(
      updateProduct(missingId, updateProductSchema.parse({ name: "Nobody" }), actor),
    );
    expect(error.statusCode).toBe(404);

    expect(await getProductAdmin(missingId)).toBeNull();

    const statusError = await rejection(setProductStatus(missingId, "published", actor));
    expect(statusError.statusCode).toBe(404);
  });

  it("moves a product between statuses and logs the transition", async () => {
    const published = await setProductStatus(zebraId, "published", actor);
    expect(published.status).toBe("published");

    const log = await ActivityLog.findOne({
      module: "products",
      action: "status_changed",
      targetId: zebraId,
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({ from: "draft", to: "published" });
  });

  it("does not log a no-op status change", async () => {
    const before = await ActivityLog.countDocuments({
      action: "status_changed",
      targetId: zebraId,
    });

    const result = await setProductStatus(zebraId, "published", actor);
    expect(result.status).toBe("published");

    const after = await ActivityLog.countDocuments({
      action: "status_changed",
      targetId: zebraId,
    });
    expect(after).toBe(before);
  });

  /* ---------------- images ---------------- */

  it("validates and stores an upload with its parsed dimensions", async () => {
    const image = await addProductImage(
      zebraId,
      { buffer: makePng(640, 480), fileName: "front.png", mimeType: "image/png", alt: "Front" },
      actor,
    );

    expect(image).toMatchObject({ alt: "Front", width: 640, height: 480 });
    expect(image.url).toBe(`/api/images/${zebraId}/${image.id}`);
  });

  it("rejects bytes that are not an image (400)", async () => {
    const error = await rejection(
      addProductImage(
        zebraId,
        {
          buffer: Buffer.from("<html>definitely not an image</html>"),
          fileName: "fake.png",
          mimeType: "image/png",
        },
        actor,
      ),
    );

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("Unsupported image format");
  });

  it("rejects a declared MIME type that contradicts the bytes (400)", async () => {
    const error = await rejection(
      addProductImage(
        zebraId,
        { buffer: makePng(10, 10), fileName: "photo.png", mimeType: "image/jpeg" },
        actor,
      ),
    );

    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("does not match its declared type");
  });

  it("caps a product at 8 images (409)", async () => {
    for (let index = 1; index < 8; index += 1) {
      await addProductImage(zebraId, { buffer: makePng(32, 32) }, actor);
    }

    expect(await ProductImage.countDocuments({ product: zebraId })).toBe(8);

    const error = await rejection(addProductImage(zebraId, { buffer: makePng(32, 32) }, actor));
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("at most 8 images");
  });

  it("updates an image's alt text", async () => {
    const detail = await getProductAdmin(zebraId);
    expect(detail?.images).toHaveLength(8);

    const first = detail?.images[0];
    expect(first).toBeDefined();

    const updated = await updateProductImage(
      zebraId,
      first!.id,
      updateImageSchema.parse({ alt: "Much better alt" }),
      actor,
    );
    expect(updated.alt).toBe("Much better alt");

    const log = await ActivityLog.findOne({
      module: "products",
      action: "image_updated",
      targetId: zebraId,
    });
    expect(log).not.toBeNull();
  });

  it("removes an image and refuses to touch one from another product", async () => {
    const detail = await getProductAdmin(zebraId);
    const first = detail?.images[0];
    expect(first).toBeDefined();

    // The image belongs to `zebraId`, so `zebra2Id` must not be able to remove it.
    const wrongProduct = await rejection(removeProductImage(zebra2Id, first!.id, actor));
    expect(wrongProduct.statusCode).toBe(404);
    expect(await ProductImage.countDocuments({ product: zebraId })).toBe(8);

    await expect(removeProductImage(zebraId, first!.id, actor)).resolves.toEqual({
      deleted: true,
    });
    expect(await ProductImage.countDocuments({ product: zebraId })).toBe(7);

    const after = await getProductAdmin(zebraId);
    expect(after?.images).toHaveLength(7);
    expect(after?.images.some((image) => image.id === first!.id)).toBe(false);
  });

  /* ---------------- listing ---------------- */

  it("lists every status — drafts are visible to staff, not just published", async () => {
    const { items, meta } = await listProductsAdmin(
      parseAdminProductQuery({ q: "zebra", limit: "50" }),
    );

    expect(meta.total).toBe(2);
    expect(items.map((item) => item.status).sort()).toEqual(["draft", "published"]);
    expect(items.find((item) => item.slug === "zebra-phone")?.imageCount).toBe(7);
    expect(items.find((item) => item.slug === "zebra-phone-2")?.image).toBeNull();
  });

  it("filters by status and by category/brand slug", async () => {
    const drafts = await listProductsAdmin(parseAdminProductQuery({ q: "zebra", status: "draft" }));
    expect(drafts.items.map((item) => item.slug)).toEqual(["zebra-phone-2"]);

    const published = await listProductsAdmin(
      parseAdminProductQuery({ q: "zebra", status: "published" }),
    );
    expect(published.items.map((item) => item.slug)).toEqual(["zebra-phone"]);

    const byCategory = await listProductsAdmin(
      parseAdminProductQuery({ category: "gadgets", limit: "50" }),
    );
    expect(byCategory.meta.total).toBe(2);

    const byBrand = await listProductsAdmin(parseAdminProductQuery({ brand: "acme" }));
    expect(byBrand.items.map((item) => item.slug)).toEqual(["zebra-phone"]);
  });

  it("returns an empty page for an unknown category or brand slug", async () => {
    const unknownCategory = await listProductsAdmin(
      parseAdminProductQuery({ category: "no-such-category" }),
    );
    expect(unknownCategory.items).toHaveLength(0);
    expect(unknownCategory.meta.total).toBe(0);

    const unknownBrand = await listProductsAdmin(
      parseAdminProductQuery({ brand: "no-such-brand" }),
    );
    expect(unknownBrand.meta.total).toBe(0);
  });

  it("sorts by price and paginates", async () => {
    const byPrice = await listProductsAdmin(parseAdminProductQuery({ q: "zebra", sort: "price" }));
    expect(byPrice.items.map((item) => item.slug)).toEqual(["zebra-phone", "zebra-phone-2"]);
    expect(byPrice.items.map((item) => item.price)).toEqual([1400, 100]);

    const firstPage = await listProductsAdmin(
      parseAdminProductQuery({ q: "zebra", limit: "1", page: "1" }),
    );
    expect(firstPage.items).toHaveLength(1);
    expect(firstPage.meta).toMatchObject({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      hasNextPage: true,
      hasPrevPage: false,
    });

    const secondPage = await listProductsAdmin(
      parseAdminProductQuery({ q: "zebra", limit: "1", page: "2" }),
    );
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.meta).toMatchObject({ page: 2, hasNextPage: false, hasPrevPage: true });
  });

  /* ---------------- form options & audit ---------------- */

  it("includes inactive taxonomy in the form options", async () => {
    await createBrand(createBrandSchema.parse({ name: "Zebra Old Brand", isActive: false }), actor);

    const options = await loadProductFormOptions();

    expect(options.categories).toContainEqual(
      expect.objectContaining({ slug: "gadgets", isActive: true }),
    );
    expect(options.categories).toContainEqual(
      expect.objectContaining({ slug: "zebra-retired", isActive: false }),
    );
    expect(options.brands).toContainEqual(expect.objectContaining({ slug: "acme", isActive: true }));
    expect(options.brands).toContainEqual(
      expect.objectContaining({ slug: "zebra-old-brand", isActive: false }),
    );
  });

  it("records product creation and update in the audit trail", async () => {
    const created = await ActivityLog.findOne({
      module: "products",
      action: "created",
      targetId: zebraId,
    });
    expect(created).not.toBeNull();
    expect(String(created?.actor)).toBe(actor.id);
    expect(created?.actorRole).toBe("super_admin");

    // Several updates happened; find the one that changed price/stock/tags.
    const updated = await ActivityLog.findOne({
      module: "products",
      action: "updated",
      targetId: zebraId,
      "metadata.fields": { $all: ["price", "stock", "tags"] },
    });
    expect(updated).not.toBeNull();
  });

  /* ---------------- deletion ---------------- */

  it("deletes a product together with its images", async () => {
    const result = await deleteProduct(zebraId, actor);

    expect(result).toEqual({ deleted: true, imagesRemoved: 7 });
    expect(await getProductAdmin(zebraId)).toBeNull();
    expect(await ProductImage.countDocuments({ product: zebraId })).toBe(0);

    const log = await ActivityLog.findOne({
      module: "products",
      action: "deleted",
      targetId: zebraId,
    });
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({ imagesRemoved: 7 });
  });

  it("answers 404 when deleting an already-deleted product", async () => {
    const error = await rejection(deleteProduct(zebraId, actor));
    expect(error.statusCode).toBe(404);
  });
});

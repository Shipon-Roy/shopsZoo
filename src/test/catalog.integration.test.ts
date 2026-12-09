import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import {
  getBrandBySlug,
  getCategoryBySlug,
  listBrands,
  listCategories,
} from "@/services/catalog.service";
import {
  getFeaturedProducts,
  getProductBySlug,
  getNewArrivals,
  getRelatedProducts,
  listProducts,
} from "@/services/products.service";
import { defaultProductQuery, parseProductQuery } from "@/lib/validations/catalog.schema";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Phase 3 integration tests against a real MongoDB instance.
 *
 * Covers the storefront read model end-to-end: status visibility, filters,
 * sorts, pagination, relation hydration and taxonomy counts.
 *
 * Only the four catalogue collections are wiped — never other suites' data.
 */
let mongod: MongoMemoryServer | null = null;

interface Fixtures {
  fashionId: string;
  electronicsId: string;
  samsungId: string;
  xiaomiId: string;
  alphaId: string;
  hiddenCategoryId: string;
}

let fx: Fixtures;

function baseQuery(overrides: Record<string, unknown> = {}) {
  const parsed = parseProductQuery(overrides);
  if (!parsed.success) throw new Error(`Invalid test query: ${JSON.stringify(overrides)}`);
  return parsed.data;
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
  ]);

  // ---- Taxonomy -------------------------------------------------------
  const [fashion, electronics, hidden, samsung, xiaomi] = await Promise.all([
    Category.create({ name: "Fashion", slug: "fashion", sortOrder: 0 }),
    Category.create({ name: "Electronics", slug: "electronics", sortOrder: 1 }),
    Category.create({
      name: "Hidden",
      slug: "hidden",
      isActive: false,
      sortOrder: 2,
    }),
    Brand.create({ name: "Samsung", slug: "samsung" }),
    Brand.create({ name: "Xiaomi", slug: "xiaomi" }),
  ]);

  // ---- Products -------------------------------------------------------
  // createdAt is explicit so "newest" ordering is deterministic.
  const alpha = await Product.create({
    name: "Alpha Phone",
    slug: "alpha-phone",
    description: "A test phone.",
    category: electronics._id,
    brand: samsung._id,
    sku: "SZ-0001",
    price: 100,
    stock: 10,
    status: "published",
    isFeatured: true,
    soldCount: 50,
    tags: ["phone"],
    createdAt: new Date("2026-01-01T00:00:00Z"),
  });

  await Promise.all([
    Product.create({
      name: "Beta Laptop",
      slug: "beta-laptop",
      description: "A test laptop.",
      category: electronics._id,
      brand: xiaomi._id,
      sku: "SZ-0002",
      price: 200,
      stock: 0,
      status: "published",
      soldCount: 10,
      tags: ["laptop"],
      createdAt: new Date("2026-02-01T00:00:00Z"),
    }),
    Product.create({
      name: "Gamma Shirt",
      slug: "gamma-shirt",
      description: "A test shirt.",
      category: fashion._id,
      price: 50,
      compareAtPrice: 75,
      stock: 5,
      status: "published",
      tags: ["shirt"],
      createdAt: new Date("2026-03-01T00:00:00Z"),
    }),
    Product.create({
      name: "Delta Draft Gadget",
      slug: "delta-draft-gadget",
      description: "Draft — must stay invisible.",
      category: electronics._id,
      price: 10,
      stock: 5,
      status: "draft",
    }),
    Product.create({
      name: "Epsilon Archived Gadget",
      slug: "epsilon-archived-gadget",
      description: "Archived — must stay invisible.",
      category: electronics._id,
      price: 20,
      stock: 5,
      status: "archived",
    }),
  ]);

  // ---- Images (metadata only matters for reads; data stays minimal) ----
  await ProductImage.create({
    product: alpha._id,
    alt: "Alpha Phone front",
    sortOrder: 0,
    contentType: "image/png",
    width: 600,
    height: 600,
    data: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    sizeBytes: 4,
  });
  await ProductImage.create({
    product: alpha._id,
    alt: "Alpha Phone back",
    sortOrder: 1,
    contentType: "image/png",
    width: 600,
    height: 600,
    data: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    sizeBytes: 4,
  });

  fx = {
    fashionId: fashion._id.toString(),
    electronicsId: electronics._id.toString(),
    samsungId: samsung._id.toString(),
    xiaomiId: xiaomi._id.toString(),
    alphaId: alpha._id.toString(),
    hiddenCategoryId: hidden._id.toString(),
  };
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

describe("listProducts — visibility", () => {
  it("returns only published products", async () => {
    const { items, meta } = await listProducts(defaultProductQuery());

    expect(meta.total).toBe(3);
    expect(items.map((item) => item.slug).sort()).toEqual([
      "alpha-phone",
      "beta-laptop",
      "gamma-shirt",
    ]);
  });

  it("never leaks drafts through the search term", async () => {
    const { items } = await listProducts(baseQuery({ q: "draft" }));
    expect(items).toHaveLength(0);
  });

  it("returns an empty page for an unknown category slug", async () => {
    const { items, meta } = await listProducts(baseQuery({ category: "no-such-cat" }));
    expect(items).toHaveLength(0);
    expect(meta.total).toBe(0);
  });

  it("returns an empty page for an inactive category", async () => {
    const { items } = await listProducts(baseQuery({ category: "hidden" }));
    expect(items).toHaveLength(0);
  });
});

describe("listProducts — filters", () => {
  it("filters by resolved category id", async () => {
    const { items } = await listProducts(baseQuery({ category: "electronics" }));
    expect(items.map((item) => item.slug).sort()).toEqual(["alpha-phone", "beta-laptop"]);
  });

  it("filters by resolved brand id", async () => {
    const { items } = await listProducts(baseQuery({ brand: "samsung" }));
    expect(items.map((item) => item.slug)).toEqual(["alpha-phone"]);
  });

  it("filters by price range with both bounds", async () => {
    const { items } = await listProducts(baseQuery({ minPrice: 60, maxPrice: 150 }));
    expect(items.map((item) => item.slug)).toEqual(["alpha-phone"]);
  });

  it("filters in-stock products", async () => {
    const { items } = await listProducts(baseQuery({ inStock: "true" }));
    expect(items.map((item) => item.slug).sort()).toEqual([
      "alpha-phone",
      "gamma-shirt",
    ]);
  });

  it("filters featured products", async () => {
    const { items } = await listProducts(baseQuery({ featured: "true" }));
    expect(items.map((item) => item.slug)).toEqual(["alpha-phone"]);
  });

  it("searches name and tags", async () => {
    const byName = await listProducts(baseQuery({ q: "phone" }));
    expect(byName.items.map((item) => item.slug)).toEqual(["alpha-phone"]);

    const byTag = await listProducts(baseQuery({ q: "shirt" }));
    expect(byTag.items.map((item) => item.slug)).toEqual(["gamma-shirt"]);
  });

  it("treats regex metacharacters in q literally", async () => {
    const { items } = await listProducts(baseQuery({ q: ".*" }));
    expect(items).toHaveLength(0);
  });
});

describe("listProducts — sorting and pagination", () => {
  it("sorts by price ascending and descending", async () => {
    const asc = await listProducts(baseQuery({ sort: "price_asc" }));
    expect(asc.items.map((item) => item.price)).toEqual([50, 100, 200]);

    const desc = await listProducts(baseQuery({ sort: "price_desc" }));
    expect(desc.items.map((item) => item.price)).toEqual([200, 100, 50]);
  });

  it("sorts newest first", async () => {
    const { items } = await listProducts(baseQuery({ sort: "newest" }));
    expect(items.map((item) => item.slug)).toEqual([
      "gamma-shirt",
      "beta-laptop",
      "alpha-phone",
    ]);
  });

  it("sorts by popularity (soldCount)", async () => {
    const { items } = await listProducts(baseQuery({ sort: "popular" }));
    expect(items.map((item) => item.slug)).toEqual([
      "alpha-phone",
      "beta-laptop",
      "gamma-shirt",
    ]);
  });

  it("paginates with correct metadata", async () => {
    const first = await listProducts(baseQuery({ limit: 2, page: 1 }));
    expect(first.items).toHaveLength(2);
    expect(first.meta).toMatchObject({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNextPage: true,
      hasPrevPage: false,
    });

    const second = await listProducts(baseQuery({ limit: 2, page: 2 }));
    expect(second.items).toHaveLength(1);
    expect(second.meta).toMatchObject({
      page: 2,
      hasNextPage: false,
      hasPrevPage: true,
    });
  });
});

describe("listProducts — relation hydration", () => {
  it("hydrates category, brand and primary image without N+1 surprises", async () => {
    const { items } = await listProducts(baseQuery({ q: "alpha" }));
    const alpha = items[0];

    expect(alpha.category).toEqual({
      id: fx.electronicsId,
      name: "Electronics",
      slug: "electronics",
    });
    expect(alpha.brand).toEqual({
      id: fx.samsungId,
      name: "Samsung",
      slug: "samsung",
    });
    expect(alpha.image).toMatchObject({
      alt: "Alpha Phone front",
      width: 600,
      height: 600,
    });
    expect(alpha.image?.url).toBe(
      `/api/images/${fx.alphaId}/${alpha.image?.id}`,
    );
  });

  it("leaves brand and image null when absent", async () => {
    const { items } = await listProducts(baseQuery({ q: "gamma" }));
    expect(items[0].brand).toBeNull();
    expect(items[0].image).toBeNull();
    expect(items[0].compareAtPrice).toBe(75);
  });
});

describe("getProductBySlug", () => {
  it("returns a hydrated published product", async () => {
    const product = await getProductBySlug("alpha-phone");

    expect(product).not.toBeNull();
    expect(product?.name).toBe("Alpha Phone");
    expect(product?.sku).toBe("SZ-0001");
    expect(product?.images).toHaveLength(2);
    expect(product?.category?.slug).toBe("electronics");
    expect(product?.brand?.slug).toBe("samsung");
  });

  it("hides draft and archived products", async () => {
    expect(await getProductBySlug("delta-draft-gadget")).toBeNull();
    expect(await getProductBySlug("epsilon-archived-gadget")).toBeNull();
  });

  it("returns null for unknown slugs", async () => {
    expect(await getProductBySlug("does-not-exist")).toBeNull();
  });
});

describe("home page rails", () => {
  it("returns only featured products, best sellers first", async () => {
    const products = await getFeaturedProducts(8);
    expect(products.map((product) => product.slug)).toEqual(["alpha-phone"]);
  });

  it("returns published products newest first", async () => {
    const products = await getNewArrivals(8);
    expect(products.map((product) => product.slug)).toEqual([
      "gamma-shirt",
      "beta-laptop",
      "alpha-phone",
    ]);
  });

  it("returns same-category alternatives excluding the product itself", async () => {
    const related = await getRelatedProducts(fx.alphaId, fx.electronicsId, 4);
    expect(related.map((product) => product.slug)).toEqual(["beta-laptop"]);
  });
});

describe("taxonomy service", () => {
  it("lists active categories in order with published counts", async () => {
    const categories = await listCategories({ withCounts: true });

    expect(categories.map((category) => category.slug)).toEqual([
      "fashion",
      "electronics",
    ]);
    expect(categories.find((c) => c.slug === "electronics")?.productCount).toBe(2);
    expect(categories.find((c) => c.slug === "fashion")?.productCount).toBe(1);
  });

  it("never exposes inactive categories by slug", async () => {
    expect(await getCategoryBySlug("hidden")).toBeNull();
    expect(await getCategoryBySlug("electronics")).not.toBeNull();
    expect(await getCategoryBySlug("nope")).toBeNull();
  });

  it("lists active brands with published counts", async () => {
    const brands = await listBrands({ withCounts: true });

    expect(brands.map((brand) => brand.slug)).toEqual(["samsung", "xiaomi"]);
    expect(brands.find((b) => b.slug === "samsung")?.productCount).toBe(1);
    expect(brands.find((b) => b.slug === "xiaomi")?.productCount).toBe(1);
  });

  it("resolves a single brand by slug", async () => {
    const brand = await getBrandBySlug("xiaomi");
    expect(brand?.name).toBe("Xiaomi");
    expect(await getBrandBySlug("apple")).toBeNull();
  });
});

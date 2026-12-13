import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { requirePermission, type AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import {
  ApiError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/lib/errors/api-error";
import { PAGINATION } from "@/config/constants";
import { ActivityLog } from "@/models/ActivityLog";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { ProductVersion } from "@/models/ProductVersion";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import {
  createProductSchema,
  setProductStatusSchema,
  updateProductSchema,
} from "@/lib/validations/admin.schema";
import { parseProductVersionsQuery } from "@/lib/validations/product-version.schema";
import {
  createProduct,
  getProductAdmin,
  setProductStatus,
  updateProduct,
} from "@/services/product-admin.service";
import {
  getProductVersion,
  listProductVersions,
  recordProductVersion,
  restoreProductVersion,
} from "@/services/product-versions.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 9 (S1) integration tests: product version history.
 *
 * Covers the recording hooks (create / update / status change), the
 * append-only guarantees (no-op edits and repeated statuses write
 * nothing; restore never rewrites rows), the read side (ordering,
 * pagination, label + actor hydration, cross-product 404s), restore
 * semantics (snapshot re-applied, new row appended, slug conflicts 409,
 * activity row) and the RBAC split around `products:view` /
 * `products:update`. Permission probes run through the real
 * `requirePermission()` guard with a mocked session — the exact checks
 * the routes execute.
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

function signIn(userId: string, role: string, name = "Tester"): void {
  sessionState.user = {
    id: userId,
    email: `${role}@shopszoo.test`,
    name,
    role,
    isBlocked: false,
  };
}

let mongod: MongoMemoryServer | null = null;

const actor: AuthContext = {
  id: new mongoose.Types.ObjectId().toString(),
  name: "Phase 9 Tester",
  email: "phase9@shopszoo.test",
  role: "super_admin",
  permissions: [],
  isBlocked: false,
};

interface Fixtures {
  superAdminId: string;
  viewModId: string;
  editModId: string;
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

/** Valid create payload bound to the seeded taxonomy. */
function productInput(overrides: Record<string, unknown> = {}) {
  return createProductSchema.parse({
    name: "Origin Product",
    description: "The original storefront copy.",
    category: fx.categoryId,
    brand: fx.brandId,
    price: 1000,
    stock: 10,
    status: "draft",
    ...overrides,
  });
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
    ActivityLog.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    ProductVersion.deleteMany({}),
    ProductImage.deleteMany({}),
    Product.deleteMany({}),
    Category.deleteMany({}),
    Brand.deleteMany({}),
  ]);

  // Unique indexes back the slug/SKU conflicts and the version sequence.
  await Promise.all([
    ActivityLog.init(),
    User.init(),
    Product.init(),
    ProductVersion.init(),
  ]);

  const [superAdminRole, modRole] = await Promise.all([
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
  ]);

  const [superAdmin, viewMod, editMod] = await Promise.all([
    User.create({
      // Created with the actor's id so version rows written by `actor`
      // hydrate to a real name instead of "Deleted account".
      _id: new mongoose.Types.ObjectId(actor.id),
      name: actor.name,
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: superAdminRole._id,
    }),
    User.create({
      name: "Version Viewer",
      email: "viewer@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:view"],
    }),
    User.create({
      name: "Version Editor",
      email: "editor@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:update"],
    }),
  ]);

  const [category, brand] = await Promise.all([
    Category.create({ name: "Gadgets", slug: "gadgets", sortOrder: 1 }),
    Brand.create({ name: "Acme", slug: "acme" }),
  ]);

  fx = {
    superAdminId: superAdmin._id.toString(),
    viewModId: viewMod._id.toString(),
    editModId: editMod._id.toString(),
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
/* Recording (write hooks in product-admin.service)                    */
/* ------------------------------------------------------------------ */

describe("version recording", () => {
  it("writes v1 (created) with the full snapshot on create", async () => {
    const product = await createProduct(productInput(), actor);

    const { items, meta } = await listProductVersions(product.id, { page: 1, limit: 10 });

    expect(meta.total).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      version: 1,
      changeType: "created",
      changedBy: { id: actor.id, name: actor.name },
    });
    expect(items[0].changedFields).toHaveLength(14);
    expect(items[0].changedFields).toEqual(
      expect.arrayContaining([
        "name",
        "slug",
        "description",
        "category",
        "price",
        "stock",
        "status",
      ]),
    );
    expect(items[0].snapshot).toMatchObject({
      name: "Origin Product",
      slug: "origin-product",
      price: 1000,
      stock: 10,
      status: "draft",
      categoryName: "Gadgets",
      brandName: "Acme",
    });
  });

  it("records an updated version with only the changed fields, leaving v1 untouched", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(
      product.id,
      updateProductSchema.parse({ name: "Renamed Product", price: 1200 }),
      actor,
    );

    const { items } = await listProductVersions(product.id, { page: 1, limit: 10 });

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ version: 2, changeType: "updated" });
    expect([...items[0].changedFields].sort()).toEqual(["name", "price"]);
    expect(items[0].snapshot.name).toBe("Renamed Product");
    expect(items[0].snapshot.price).toBe(1200);

    // Append-only: the original row still holds the original state.
    expect(items[1]).toMatchObject({ version: 1, changeType: "created" });
    expect(items[1].snapshot.name).toBe("Origin Product");
    expect(items[1].snapshot.price).toBe(1000);
  });

  it("writes nothing for a no-op update", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(product.id, updateProductSchema.parse({ name: "Origin Product" }), actor);

    const { items, meta } = await listProductVersions(product.id, { page: 1, limit: 10 });
    expect(meta.total).toBe(1);
    expect(items[0].version).toBe(1);
  });

  it("records a status_changed version whose snapshot carries the new status", async () => {
    const product = await createProduct(productInput(), actor);
    await setProductStatus(product.id, setProductStatusSchema.parse({ status: "published" }).status, actor);

    const { items } = await listProductVersions(product.id, { page: 1, limit: 10 });

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      version: 2,
      changeType: "status_changed",
      changedFields: ["status"],
    });
    expect(items[0].snapshot.status).toBe("published");
    // v1 still says what the product was before the flip.
    expect(items[1].snapshot.status).toBe("draft");
  });

  it("writes nothing when the status does not actually change", async () => {
    const product = await createProduct(productInput(), actor);
    await setProductStatus(product.id, "published", actor);
    await setProductStatus(product.id, "published", actor);

    const { meta } = await listProductVersions(product.id, { page: 1, limit: 10 });
    expect(meta.total).toBe(2);
  });

  it("never throws from recordProductVersion — it logs and returns null", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await recordProductVersion({
        productId: "not-an-object-id",
        changeType: "updated",
        changedFields: ["name"],
        snapshot: {
          name: "X",
          slug: "x",
          description: "d",
          category: new mongoose.Types.ObjectId(),
          price: 1,
          stock: 1,
          tags: [],
          isFeatured: false,
          status: "draft",
          lowStockThreshold: 5,
        },
      });

      expect(result).toBeNull();
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

describe("listProductVersions", () => {
  it("returns versions newest-first with honest pagination meta", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(product.id, updateProductSchema.parse({ price: 1100 }), actor);
    await setProductStatus(product.id, "published", actor);

    const { items, meta } = await listProductVersions(product.id, { page: 1, limit: 10 });

    expect(items.map((entry) => entry.version)).toEqual([3, 2, 1]);
    expect(meta).toMatchObject({ page: 1, limit: 10, total: 3, totalPages: 1, hasNextPage: false, hasPrevPage: false });
  });

  it("pages through the history without dropping or duplicating rows", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(product.id, updateProductSchema.parse({ price: 1100 }), actor);
    await setProductStatus(product.id, "published", actor);

    const page2 = await listProductVersions(product.id, { page: 2, limit: 2 });

    expect(page2.items.map((entry) => entry.version)).toEqual([1]);
    expect(page2.meta).toMatchObject({ page: 2, limit: 2, total: 3, totalPages: 2, hasPrevPage: true, hasNextPage: false });
  });

  it("hydrates category, brand and actor labels", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(product.id, updateProductSchema.parse({ name: "Labelled" }), actor);

    const { items } = await listProductVersions(product.id, { page: 1, limit: 10 });

    expect(items[0].snapshot.categoryName).toBe("Gadgets");
    expect(items[0].snapshot.brandName).toBe("Acme");
    expect(items[0].changedBy).toEqual({ id: actor.id, name: actor.name });
  });

  it("renders a system row (changedBy null) without an actor", async () => {
    const product = await createProduct(productInput(), actor);
    const before = await listProductVersions(product.id, { page: 1, limit: 10 });

    // The scheduled-publishing writer (S2) records with no actor.
    const assigned = await recordProductVersion({
      productId: product.id,
      changeType: "status_changed",
      changedFields: ["status"],
      changedBy: null,
      snapshot: before.items[0].snapshot,
    });

    expect(assigned).toBe(2);
    const { items } = await listProductVersions(product.id, { page: 1, limit: 10 });
    expect(items[0].changedBy).toBeNull();
  });

  it("404s for a product that does not exist", async () => {
    const error = await rejection(
      listProductVersions(new mongoose.Types.ObjectId().toString(), { page: 1, limit: 10 }),
    );
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);
  });
});

describe("getProductVersion", () => {
  it("returns one version with its snapshot", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(product.id, updateProductSchema.parse({ stock: 42 }), actor);

    const list = await listProductVersions(product.id, { page: 1, limit: 10 });
    const detail = await getProductVersion(product.id, list.items[0].id);

    expect(detail).toMatchObject({ version: 2, changeType: "updated", changedFields: ["stock"] });
    expect(detail.snapshot.stock).toBe(42);
  });

  it("404s when the version belongs to a different product", async () => {
    const a = await createProduct(productInput({ name: "Product A" }), actor);
    const b = await createProduct(productInput({ name: "Product B" }), actor);

    const listA = await listProductVersions(a.id, { page: 1, limit: 10 });

    const error = await rejection(getProductVersion(b.id, listA.items[0].id));
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);
  });

  it("404s for an unknown version id", async () => {
    const product = await createProduct(productInput(), actor);

    const error = await rejection(
      getProductVersion(product.id, new mongoose.Types.ObjectId().toString()),
    );
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.statusCode).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
/* Restore                                                             */
/* ------------------------------------------------------------------ */

describe("restoreProductVersion", () => {
  it("re-applies the snapshot and appends a restored version without rewriting history", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(
      product.id,
      updateProductSchema.parse({ name: "Renamed Product", price: 1200 }),
      actor,
    );
    await setProductStatus(product.id, "published", actor);

    const before = await listProductVersions(product.id, { page: 1, limit: 10 });
    const v1 = before.items[before.items.length - 1];

    const result = await restoreProductVersion(product.id, v1.id, actor);

    expect(result.changedFields).toEqual(expect.arrayContaining(["name", "price", "status"]));
    expect(result.version).toBe(4);

    const restored = await getProductAdmin(product.id);
    expect(restored).toMatchObject({
      name: "Origin Product",
      price: 1000,
      status: "draft",
    });

    // History: the three original rows survive, the restore is a fourth.
    const after = await listProductVersions(product.id, { page: 1, limit: 10 });
    expect(after.items.map((entry) => entry.version)).toEqual([4, 3, 2, 1]);
    expect(after.items[0]).toMatchObject({ version: 4, changeType: "restored" });
    expect(after.items[0].note).toContain("Restored from version 1");
    expect(after.items[1].snapshot.name).toBe("Renamed Product");
  });

  it("writes an activity-log entry for the restore", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(product.id, updateProductSchema.parse({ stock: 5 }), actor);

    const before = await listProductVersions(product.id, { page: 1, limit: 10 });
    await restoreProductVersion(product.id, before.items[before.items.length - 1].id, actor);

    const log = await ActivityLog.findOne({
      module: "products",
      action: "restored",
      targetId: product.id,
    }).lean();

    expect(log).not.toBeNull();
    expect(log?.description).toContain("version 1");
    expect(log?.metadata).toMatchObject({ fromVersion: 1 });
  });

  it("answers 409 when another product has taken the slug", async () => {
    const a = await createProduct(productInput({ name: "Alpha Product" }), actor);
    await updateProduct(a.id, updateProductSchema.parse({ slug: "alpha-main" }), actor);
    // Product B now owns the slug product A's v1 snapshot wants back.
    await createProduct(productInput({ name: "Beta Product", slug: "alpha-product" }), actor);

    const list = await listProductVersions(a.id, { page: 1, limit: 10 });
    const v1 = list.items[list.items.length - 1];

    const error = await rejection(restoreProductVersion(a.id, v1.id, actor));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain("alpha-product");

    // The failed restore changed nothing.
    const current = await getProductAdmin(a.id);
    expect(current?.slug).toBe("alpha-main");
  });

  it("restoring the current version is a no-op that still appends a row", async () => {
    const product = await createProduct(productInput(), actor);
    await updateProduct(product.id, updateProductSchema.parse({ stock: 7 }), actor);

    const list = await listProductVersions(product.id, { page: 1, limit: 10 });
    const latest = list.items[0]; // v2 == current state

    const result = await restoreProductVersion(product.id, latest.id, actor);

    expect(result.changedFields).toEqual([]);
    expect(result.version).toBe(3);

    const after = await listProductVersions(product.id, { page: 1, limit: 10 });
    expect(after.items.map((entry) => entry.version)).toEqual([3, 2, 1]);
    expect(after.items[0].changeType).toBe("restored");
  });
});

/* ------------------------------------------------------------------ */
/* Page query parsing (lenient)                                        */
/* ------------------------------------------------------------------ */

describe("parseProductVersionsQuery", () => {
  it("accepts valid page/limit values", () => {
    expect(parseProductVersionsQuery({ page: "3", limit: "5" })).toEqual({ page: 3, limit: 5 });
  });

  it("degrades invalid or hostile values to defaults, field by field", () => {
    expect(parseProductVersionsQuery({ page: "abc", limit: "999" })).toEqual({
      page: PAGINATION.DEFAULT_PAGE,
      limit: PAGINATION.DEFAULT_LIMIT,
    });
    // Multi-valued params are treated as absent rather than throwing.
    expect(parseProductVersionsQuery({ page: ["1", "2"] })).toEqual({
      page: PAGINATION.DEFAULT_PAGE,
      limit: PAGINATION.DEFAULT_LIMIT,
    });
    expect(parseProductVersionsQuery({})).toEqual({
      page: PAGINATION.DEFAULT_PAGE,
      limit: PAGINATION.DEFAULT_LIMIT,
    });
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the routes run)                 */
/* ------------------------------------------------------------------ */

describe("version RBAC guards", () => {
  it("lets a super admin read the history", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("products", "view")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
  });

  it("lets a products:view moderator read but not restore", async () => {
    signIn(fx.viewModId, "moderator", "Version Viewer");

    await expect(requirePermission("products", "view")).resolves.toMatchObject({
      id: fx.viewModId,
    });

    const error = await rejection(requirePermission("products", "update"));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("products:update");
  });

  it("lets a products:update moderator restore", async () => {
    signIn(fx.editModId, "moderator", "Version Editor");
    await expect(requirePermission("products", "update")).resolves.toMatchObject({
      id: fx.editModId,
    });
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("products", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

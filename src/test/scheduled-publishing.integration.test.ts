import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { ApiError, BadRequestError } from "@/lib/errors/api-error";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { ProductVersion } from "@/models/ProductVersion";
import {
  createProductSchema,
  updateProductSchema,
} from "@/lib/validations/admin.schema";
import { defaultProductQuery } from "@/lib/validations/catalog.schema";
import {
  createProduct,
  getProductAdmin,
  setProductStatus,
  updateProduct,
} from "@/services/product-admin.service";
import { listProducts } from "@/services/products.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 9 (S2) integration tests: scheduled publishing.
 *
 * Covers the validation rules (future-only, draft-only, clear-vs-set),
 * the stored schedule through create/update, manual status changes
 * clearing the schedule, and the lazy storefront flip: a due draft goes
 * live on the next read, appends a *system* version row (changedBy
 * null), and flips at most once across repeated reads. There is no cron
 * anywhere — these tests assert the storefront itself is the scheduler.
 */

let mongod: MongoMemoryServer | null = null;

const actor: AuthContext = {
  id: new mongoose.Types.ObjectId().toString(),
  name: "Schedule Tester",
  email: "schedule@shopszoo.test",
  role: "super_admin",
  permissions: [],
  isBlocked: false,
};

let categoryId: string;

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

function productInput(overrides: Record<string, unknown> = {}) {
  return createProductSchema.parse({
    name: "Scheduled Product",
    description: "A product with a publish schedule.",
    category: categoryId,
    price: 500,
    stock: 5,
    status: "draft",
    ...overrides,
  });
}

/** Whole-minute future/past instants (datetime-local precision). */
const inTwoHours = () => new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 2 * 60 * 60_000);
const anHourAgo = () => new Date(Math.floor(Date.now() / 60_000) * 60_000 - 60 * 60_000);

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
    ProductVersion.deleteMany({}),
    ProductImage.deleteMany({}),
    Product.deleteMany({}),
    Category.deleteMany({}),
  ]);

  await Promise.all([Product.init(), ProductVersion.init()]);

  const category = await Category.create({ name: "Widgets", slug: "widgets", sortOrder: 1 });
  categoryId = category._id.toString();
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

/* ------------------------------------------------------------------ */
/* Schema validation                                                    */
/* ------------------------------------------------------------------ */

describe("schedule validation", () => {
  it("accepts a future schedule on a draft", () => {
    const parsed = createProductSchema.parse({
      ...productInput(),
      publishAt: inTwoHours().toISOString(),
    });
    expect(parsed.publishAt).toBeInstanceOf(Date);
    expect(parsed.publishAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("treats an empty datetime-local value as no schedule", () => {
    const parsed = createProductSchema.parse({ ...productInput(), publishAt: "" });
    expect(parsed.publishAt).toBeUndefined();
  });

  it("rejects a past schedule", () => {
    expect(() =>
      createProductSchema.parse({ ...productInput(), publishAt: anHourAgo().toISOString() }),
    ).toThrow();
  });

  it("rejects a schedule on a non-draft product", () => {
    expect(() =>
      createProductSchema.parse({
        ...productInput({ status: "published" }),
        publishAt: inTwoHours().toISOString(),
      }),
    ).toThrow();
  });

  it("rejects setting and clearing the schedule in one update", () => {
    expect(() =>
      updateProductSchema.parse({
        publishAt: inTwoHours().toISOString(),
        clearSchedule: true,
      }),
    ).toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* Write side                                                          */
/* ------------------------------------------------------------------ */

describe("scheduled create/update", () => {
  it("stores a future schedule on a draft", async () => {
    const when = inTwoHours();
    const product = await createProduct(
      createProductSchema.parse({ ...productInput(), publishAt: when.toISOString() }),
      actor,
    );

    expect(product.status).toBe("draft");
    expect(product.publishAt).not.toBeNull();
    expect(new Date(product.publishAt!).getTime()).toBe(when.getTime());
  });

  it("refuses a schedule on a non-draft (service-level rule)", async () => {
    const error = await rejection(
      createProduct(
        { ...createProductSchema.parse(productInput({ status: "published" })), publishAt: inTwoHours() },
        actor,
      ),
    );
    expect(error).toBeInstanceOf(BadRequestError);
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("draft");
  });

  it("schedules an existing draft and records a version row", async () => {
    const product = await createProduct(productInput(), actor);
    const when = inTwoHours();

    await updateProduct(
      product.id,
      updateProductSchema.parse({ publishAt: when.toISOString() }),
      actor,
    );

    const detail = await getProductAdmin(product.id);
    expect(new Date(detail!.publishAt!).getTime()).toBe(when.getTime());

    const latest = await ProductVersion.findOne({ product: product.id })
      .sort({ version: -1 })
      .lean();
    expect(latest?.changedFields).toContain("publishAt");
    expect(latest?.version).toBe(2);
  });

  it("refuses to schedule a product that is already published", async () => {
    const product = await createProduct(productInput(), actor);
    await setProductStatus(product.id, "published", actor);

    const error = await rejection(
      updateProduct(product.id, updateProductSchema.parse({ publishAt: inTwoHours().toISOString() }), actor),
    );
    expect(error).toBeInstanceOf(BadRequestError);
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("draft");
  });

  it("clearSchedule removes the schedule and records it", async () => {
    const product = await createProduct(
      createProductSchema.parse({ ...productInput(), publishAt: inTwoHours().toISOString() }),
      actor,
    );

    await updateProduct(product.id, updateProductSchema.parse({ clearSchedule: true }), actor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.publishAt).toBeNull();

    const latest = await ProductVersion.findOne({ product: product.id })
      .sort({ version: -1 })
      .lean();
    expect(latest?.changedFields).toContain("publishAt");
  });

  it("re-sending the identical schedule is a no-op (no version row)", async () => {
    const when = inTwoHours();
    const product = await createProduct(
      createProductSchema.parse({ ...productInput(), publishAt: when.toISOString() }),
      actor,
    );

    await updateProduct(
      product.id,
      updateProductSchema.parse({ publishAt: when.toISOString() }),
      actor,
    );

    const versions = await ProductVersion.countDocuments({ product: product.id });
    expect(versions).toBe(1); // only the "created" row
  });
});

/* ------------------------------------------------------------------ */
/* Manual status changes cancel the schedule                           */
/* ------------------------------------------------------------------ */

describe("manual status changes", () => {
  it("publishing manually clears the schedule and records both fields", async () => {
    const product = await createProduct(
      createProductSchema.parse({ ...productInput(), publishAt: inTwoHours().toISOString() }),
      actor,
    );

    await setProductStatus(product.id, "published", actor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.status).toBe("published");
    expect(detail!.publishAt).toBeNull();

    const latest = await ProductVersion.findOne({ product: product.id })
      .sort({ version: -1 })
      .lean();
    expect(latest?.changeType).toBe("status_changed");
    expect(latest?.changedFields).toEqual(["status", "publishAt"]);

    const log = await ActivityLog.findOne({
      module: "products",
      action: "status_changed",
      targetId: product.id,
    }).lean();
    expect(log?.metadata).toMatchObject({ scheduleCleared: true });
  });
});

/* ------------------------------------------------------------------ */
/* Lazy flip on storefront reads                                       */
/* ------------------------------------------------------------------ */

describe("flipDuePublishes (storefront reads)", () => {
  /** Creates a draft whose schedule is already due (past). */
  async function createDueProduct(name: string): Promise<string> {
    const product = await createProduct(
      createProductSchema.parse({ ...productInput({ name }) }),
      actor,
    );
    // Bypass the future-only schema rule: this is the "time has passed"
    // state (an admin set it in the future; the clock caught up).
    await Product.updateOne({ _id: product.id }, { $set: { publishAt: anHourAgo() } });
    return product.id;
  }

  it("publishes a due draft on the next read and appends a system version row", async () => {
    const id = await createDueProduct("Due Product");

    const { items } = await listProducts(defaultProductQuery());
    expect(items.some((item) => item.id === id)).toBe(true);

    const doc = await Product.findById(id).lean();
    expect(doc!.status).toBe("published");
    expect(doc!.publishAt).toBeNull();

    const systemRow = await ProductVersion.findOne({ product: id, changedBy: null }).lean();
    expect(systemRow).not.toBeNull();
    expect(systemRow!.changeType).toBe("status_changed");
    expect(systemRow!.changedFields).toEqual(["status", "publishAt"]);
    expect(systemRow!.note).toBe("Scheduled publish");
    // v1 (created, by the actor) + v2 (system flip).
    expect(systemRow!.version).toBe(2);
  });

  it("leaves a future schedule untouched and hidden from the storefront", async () => {
    const product = await createProduct(
      createProductSchema.parse({
        ...productInput({ name: "Future Product" }),
        publishAt: inTwoHours().toISOString(),
      }),
      actor,
    );

    const { items } = await listProducts(defaultProductQuery());
    expect(items.some((item) => item.id === product.id)).toBe(false);

    const doc = await Product.findById(product.id).lean();
    expect(doc!.status).toBe("draft");
    expect(doc!.publishAt).not.toBeNull();

    const systemRow = await ProductVersion.findOne({ product: product.id, changedBy: null });
    expect(systemRow).toBeNull();
  });

  it("flips a product exactly once across repeated reads", async () => {
    const id = await createDueProduct("Twice Product");

    await listProducts(defaultProductQuery());
    await listProducts(defaultProductQuery());
    await listProducts(defaultProductQuery());

    const systemRows = await ProductVersion.countDocuments({ product: id, changedBy: null });
    expect(systemRows).toBe(1);

    const versions = await ProductVersion.countDocuments({ product: id });
    expect(versions).toBe(2); // created + one flip
  });

  it("never touches an already-published product carrying a stale publishAt", async () => {
    const product = await createProduct(
      createProductSchema.parse({ ...productInput({ name: "Stale Product" }), status: "published" }),
      actor,
    );
    // Direct write: a published row with a past time must not be flipped
    // (only drafts are), and must not gain a system version row.
    await Product.updateOne({ _id: product.id }, { $set: { publishAt: anHourAgo() } });

    await listProducts(defaultProductQuery());

    const systemRows = await ProductVersion.countDocuments({ product: product.id, changedBy: null });
    expect(systemRows).toBe(0);

    const doc = await Product.findById(product.id).lean();
    expect(doc!.status).toBe("published");
    expect(doc!.publishAt).not.toBeNull(); // untouched
  });
});

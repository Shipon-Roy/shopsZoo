import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { requirePermission, type AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { ApiError, BadRequestError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { getAllPermissionKeys, PERMISSION_CATALOG } from "@/lib/permissions/catalog";
import { ActivityLog } from "@/models/ActivityLog";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { ProductVersion } from "@/models/ProductVersion";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import {
  approvalActionSchema,
  createProductSchema,
  setProductStatusSchema,
} from "@/lib/validations/admin.schema";
import {
  createProduct,
  getProductAdmin,
  setProductApproval,
  setProductStatus,
} from "@/services/product-admin.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 9 (S3) integration tests: the product approval workflow.
 *
 * Covers the new `products:approve` catalog entry (43 keys), the create
 * gate (approve-holders auto-approved, everyone else starts pending,
 * only approved creators may create published), the publish gate on the
 * status endpoint, the submit/approve/reject transitions (note required
 * on reject, wrong-state 400s, 404s), the fact that approval writes an
 * activity row but *no* version row, and the RBAC split between
 * `products:update` (submit) and `products:approve` (decide) probed
 * through the real `requirePermission()` guard.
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

interface Fixtures {
  superAdminId: string;
  modId: string;
  approverId: string;
  categoryId: string;
}

let fx: Fixtures;

/** A moderator with publish rights but *no* approve right. */
let modActor: AuthContext;
/** A moderator who additionally holds `products:approve`. */
let approverActor: AuthContext;
/** Super Admin — bypasses every permission check by role. */
let adminActor: AuthContext;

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
    name: "Reviewed Product",
    description: "A product that goes through review.",
    category: fx.categoryId,
    price: 750,
    stock: 3,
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
  ]);

  await Promise.all([ActivityLog.init(), User.init(), Product.init(), ProductVersion.init()]);

  const [superAdminRole, modRole] = await Promise.all([
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
  ]);

  const [superAdmin, mod, approver] = await Promise.all([
    User.create({
      name: "Super Admin",
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: superAdminRole._id,
    }),
    User.create({
      name: "Catalog Moderator",
      email: "mod@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:view", "products:create", "products:update", "products:publish"],
    }),
    User.create({
      name: "Approving Moderator",
      email: "approver@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: [
        "products:view",
        "products:create",
        "products:update",
        "products:publish",
        "products:approve",
      ],
    }),
  ]);

  const category = await Category.create({ name: "Gadgets", slug: "gadgets", sortOrder: 1 });

  fx = {
    superAdminId: superAdmin._id.toString(),
    modId: mod._id.toString(),
    approverId: approver._id.toString(),
    categoryId: category._id.toString(),
  };

  adminActor = {
    id: fx.superAdminId,
    name: "Super Admin",
    email: "admin@shopszoo.test",
    role: "super_admin",
    permissions: [],
    isBlocked: false,
  };
  modActor = {
    id: fx.modId,
    name: "Catalog Moderator",
    email: "mod@shopszoo.test",
    role: "moderator",
    permissions: ["products:view", "products:create", "products:update", "products:publish"],
    isBlocked: false,
  };
  approverActor = {
    id: fx.approverId,
    name: "Approving Moderator",
    email: "approver@shopszoo.test",
    role: "moderator",
    permissions: [
      "products:view",
      "products:create",
      "products:update",
      "products:publish",
      "products:approve",
    ],
    isBlocked: false,
  };
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

/* ------------------------------------------------------------------ */
/* Catalog                                                             */
/* ------------------------------------------------------------------ */

describe("products:approve permission", () => {
  it("is an assignable catalog entry (43 keys total)", () => {
    expect(PERMISSION_CATALOG.products).toContain("approve");
    expect(getAllPermissionKeys()).toContain("products:approve");
    expect(getAllPermissionKeys()).toHaveLength(43);
  });
});

/* ------------------------------------------------------------------ */
/* Create gate                                                         */
/* ------------------------------------------------------------------ */

describe("create gate", () => {
  it("auto-approves Super Admin creations", async () => {
    const product = await createProduct(productInput(), adminActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.approval.status).toBe("approved");
    expect(detail!.approval.at).not.toBeNull();
  });

  it("starts moderator creations at pending", async () => {
    const product = await createProduct(productInput(), modActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.approval.status).toBe("pending");
    expect(detail!.status).toBe("draft");
  });

  it("auto-approves creations by moderators holding products:approve", async () => {
    const product = await createProduct(productInput(), approverActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.approval.status).toBe("approved");
  });

  it("refuses a moderator without approve from creating a published product", async () => {
    const error = await rejection(
      createProduct(productInput({ status: "published" }), modActor),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("approved");
  });

  it("lets Super Admin create a published product directly", async () => {
    const product = await createProduct(productInput({ status: "published" }), adminActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.status).toBe("published");
    expect(detail!.approval.status).toBe("approved");
  });
});

/* ------------------------------------------------------------------ */
/* Publish gate                                                        */
/* ------------------------------------------------------------------ */

describe("publish gate", () => {
  it("blocks a publisher without approve from publishing a pending product", async () => {
    const product = await createProduct(productInput(), modActor);

    const error = await rejection(
      setProductStatus(
        product.id,
        setProductStatusSchema.parse({ status: "published" }).status,
        modActor,
      ),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("approved");
  });

  it("lets an approve-holder publish a pending product without pre-approving it", async () => {
    const product = await createProduct(productInput(), modActor);

    await setProductStatus(product.id, "published", approverActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.status).toBe("published");
    // Publishing by an approve-holder does not fake an approval state.
    expect(detail!.approval.status).toBe("pending");
  });

  it("lets a plain publisher publish once the product is approved", async () => {
    const product = await createProduct(productInput(), modActor);
    await setProductApproval(product.id, "approve", undefined, approverActor);

    await setProductStatus(product.id, "published", modActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.status).toBe("published");
    expect(detail!.approval.status).toBe("approved");
  });

  it("never blocks non-publish status changes (archive works unapproved)", async () => {
    const product = await createProduct(productInput(), modActor); // pending
    await setProductApproval(product.id, "reject", "Bad content", approverActor);

    await setProductStatus(product.id, "archived", modActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.status).toBe("archived");
    expect(detail!.approval.status).toBe("rejected");
  });
});

/* ------------------------------------------------------------------ */
/* Workflow transitions                                                */
/* ------------------------------------------------------------------ */

describe("approval transitions", () => {
  it("approve moves pending → approved and records the reviewer", async () => {
    const product = await createProduct(productInput(), modActor);

    const result = await setProductApproval(product.id, "approve", "Looks good", approverActor);

    expect(result).toMatchObject({ status: "approved", note: "Looks good" });
    const detail = await getProductAdmin(product.id);
    expect(detail!.approval.status).toBe("approved");
    expect(detail!.approval.note).toBe("Looks good");
    expect(detail!.approval.at).toBeInstanceOf(Date);
  });

  it("reject moves pending → rejected and keeps the note", async () => {
    const product = await createProduct(productInput(), modActor);

    await setProductApproval(product.id, "reject", "Wrong category", approverActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.approval.status).toBe("rejected");
    expect(detail!.approval.note).toBe("Wrong category");

    const log = await ActivityLog.findOne({
      module: "products",
      action: "rejected",
      targetId: product.id,
    }).lean();
    expect(log).not.toBeNull();
    expect(log?.metadata).toMatchObject({ approval: "rejected", note: "Wrong category" });
  });

  it("requires a note on rejection — schema and service", async () => {
    expect(() => approvalActionSchema.parse({ action: "reject" })).toThrow();

    const product = await createProduct(productInput(), modActor);
    const error = await rejection(setProductApproval(product.id, "reject", undefined, approverActor));
    expect(error).toBeInstanceOf(BadRequestError);
    expect(error.statusCode).toBe(400);
  });

  it("resubmit moves rejected → pending and clears the stale note", async () => {
    const product = await createProduct(productInput(), modActor);
    await setProductApproval(product.id, "reject", "Fix the images", approverActor);

    await setProductApproval(product.id, "submit", undefined, modActor);

    const detail = await getProductAdmin(product.id);
    expect(detail!.approval.status).toBe("pending");
    expect(detail!.approval.note).toBeUndefined();
  });

  it("rejects transitions out of the wrong state", async () => {
    const approved = await createProduct(productInput(), adminActor); // approved at birth
    const error1 = await rejection(setProductApproval(approved.id, "approve", undefined, approverActor));
    expect(error1.statusCode).toBe(400);

    const pending = await createProduct(productInput(), modActor);
    const error2 = await rejection(setProductApproval(pending.id, "submit", undefined, modActor));
    expect(error2.statusCode).toBe(400);

    await setProductApproval(pending.id, "reject", "No", approverActor);
    const error3 = await rejection(setProductApproval(pending.id, "reject", "No again", approverActor));
    expect(error3.statusCode).toBe(400);
  });

  it("404s for an unknown product", async () => {
    const error = await rejection(
      setProductApproval(new mongoose.Types.ObjectId().toString(), "approve", undefined, approverActor),
    );
    expect(error.statusCode).toBe(404);
  });

  it("writes an activity row but no version row (content never changed)", async () => {
    const product = await createProduct(productInput(), modActor);
    const before = await ProductVersion.countDocuments({ product: product.id });

    await setProductApproval(product.id, "approve", undefined, approverActor);

    const after = await ProductVersion.countDocuments({ product: product.id });
    expect(after).toBe(before); // still just the "created" row
    expect(
      await ActivityLog.countDocuments({ module: "products", action: "approved", targetId: product.id }),
    ).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the route runs)                 */
/* ------------------------------------------------------------------ */

describe("approval RBAC guards", () => {
  it("lets a super admin decide", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("products", "approve")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
  });

  it("lets a products:approve moderator decide but denies a plain one", async () => {
    signIn(fx.approverId, "moderator", "Approving Moderator");
    await expect(requirePermission("products", "approve")).resolves.toMatchObject({
      id: fx.approverId,
    });

    signIn(fx.modId, "moderator", "Catalog Moderator");
    const error = await rejection(requirePermission("products", "approve"));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("products:approve");
  });

  it("scopes resubmit to products:update", async () => {
    signIn(fx.modId, "moderator", "Catalog Moderator");
    await expect(requirePermission("products", "update")).resolves.toMatchObject({
      id: fx.modId,
    });

    sessionState.user = null;
    const error = await rejection(requirePermission("products", "update"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

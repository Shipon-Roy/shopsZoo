import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError, ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import { requirePermission } from "@/lib/auth/guards";
import { PAGINATION } from "@/config/constants";
import { listActivityLogsQuerySchema } from "@/lib/validations/activity-log.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { listActivityLogs, recordActivity } from "@/services/activity-log.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Phase 8 integration tests: the activity-log read side.
 *
 * The audit trail is append-only, so the tests focus on what a reader
 * can do: ordering, the q/module/action/day filters, honest pagination,
 * actor population (including deleted accounts), and the RBAC split
 * around `activity_logs:view`. Permission probes run through the real
 * `requirePermission()` guard with a mocked session, so the rules
 * asserted here are the same ones the route executes.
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

const DAY = 86_400_000;
/** 15 days ago — the "old" row used by the date-range tests. */
const OLD_DAY = new Date(Date.now() - 15 * DAY);
const ymd = (date: Date) => date.toISOString().slice(0, 10);

interface Fixtures {
  superAdminId: string;
  viewId: string;
  outsiderId: string;
  customerId: string;
  /** Id of an account that was deleted after acting — actor must go null. */
  deletedActorId: string;
  /** The three seeded rows, referenced by their module/action pairs. */
  productRowId: string;
}

let fx: Fixtures;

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

/**
 * Wipes and re-creates the three base rows with deterministic
 * timestamps: product (1h ago), customer (2h ago), order (15 days ago)
 * — so "newest first" and the day filters have a stable expectation.
 */
async function seedBaseRows(): Promise<void> {
  await ActivityLog.deleteMany({});

  const [productRow] = await ActivityLog.create([
    {
      actor: fx.superAdminId,
      actorRole: "super_admin",
      action: "created",
      module: "products",
      targetId: "prod-0001",
      targetModel: "Product",
      description: "Created product Alpha",
      createdAt: new Date(Date.now() - 1 * 3_600_000),
    },
    {
      actor: fx.viewId,
      actorRole: "moderator",
      action: "updated",
      module: "customers",
      targetId: "cust-0001",
      targetModel: "User",
      description: "Updated customer cust.one@shopszoo.test",
      metadata: { fields: ["name", "phone"] },
      ip: "10.0.0.9",
      createdAt: new Date(Date.now() - 2 * 3_600_000),
    },
    {
      actor: fx.deletedActorId,
      actorRole: "moderator",
      action: "deleted",
      module: "orders",
      targetId: "ord-0001",
      description: "Deleted order SZ-D000001",
      // `createdAt` is honoured on insert (immutable only blocks later
      // updates), which keeps the ordering and day-range assertions
      // deterministic.
      createdAt: OLD_DAY,
    },
  ]);

  fx.productRowId = productRow._id.toString();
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

  await Promise.all([ActivityLog.deleteMany({}), Role.deleteMany({}), User.deleteMany({})]);
  await Promise.all([ActivityLog.init(), User.init()]);

  const [superAdminRole, modRole, customerRole] = await Promise.all([
    Role.create({ key: "super_admin", name: "Super Admin" }),
    Role.create({ key: "moderator", name: "Moderator" }),
    Role.create({ key: "customer", name: "Customer" }),
  ]);

  const [superAdmin, viewMod, outsider, customer, doomed] = await Promise.all([
    User.create({
      name: "Super Admin",
      email: "admin@shopszoo.test",
      password: "x".repeat(60),
      role: superAdminRole._id,
    }),
    User.create({
      name: "Activity Viewer",
      email: "viewer@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["activity_logs:view"],
    }),
    User.create({
      name: "Products Moderator",
      email: "products@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
      permissions: ["products:view"],
    }),
    User.create({
      name: "Store Customer",
      email: "customer@shopszoo.test",
      password: "x".repeat(60),
      role: customerRole._id,
    }),
    User.create({
      name: "Deleted Moderator",
      email: "deleted@shopszoo.test",
      password: "x".repeat(60),
      role: modRole._id,
    }),
  ]);

  // The account acts, then disappears — its rows must still render,
  // with the actor slot showing null rather than breaking the join.
  const deletedActorId = doomed._id.toString();
  await User.deleteOne({ _id: doomed._id });

  fx = {
    superAdminId: superAdmin._id.toString(),
    viewId: viewMod._id.toString(),
    outsiderId: outsider._id.toString(),
    customerId: customer._id.toString(),
    deletedActorId,
    productRowId: "",
  };

  await seedBaseRows();
}, 180_000);

afterAll(async () => {
  sessionState.user = null;
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  sessionState.user = null;
  await seedBaseRows();
});

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

describe("listActivityLogs", () => {
  it("returns rows newest first with the actor populated", async () => {
    const { items, meta } = await listActivityLogs(listActivityLogsQuerySchema.parse({}));

    expect(meta.total).toBe(3);
    expect(items.map((row) => row.module)).toEqual([
      "products",
      "customers",
      "orders",
    ]);

    const first = items[0];
    expect(first.id).toBe(fx.productRowId);
    expect(first.actor).toEqual({
      id: fx.superAdminId,
      name: "Super Admin",
      email: "admin@shopszoo.test",
    });
    expect(first).toMatchObject({
      action: "created",
      targetId: "prod-0001",
      targetModel: "Product",
      description: "Created product Alpha",
    });
    expect(first.createdAt).toBeInstanceOf(Date);
  });

  it("keeps rows of deleted accounts with a null actor", async () => {
    const { items } = await listActivityLogs(listActivityLogsQuerySchema.parse({}));

    const orphan = items.find((row) => row.module === "orders");
    expect(orphan).toBeDefined();
    expect(orphan?.actor).toBeNull();
    expect(orphan?.actorRole).toBe("moderator");
    expect(orphan?.description).toContain("SZ-D000001");
  });

  it("filters by module and action", async () => {
    const byModule = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ module: "customers" }),
    );
    expect(byModule.meta.total).toBe(1);
    expect(byModule.items[0].action).toBe("updated");

    const byAction = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ action: "deleted" }),
    );
    expect(byAction.meta.total).toBe(1);
    expect(byAction.items[0].module).toBe("orders");

    const noMatch = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ module: "coupons" }),
    );
    expect(noMatch.items).toHaveLength(0);
  });

  it("matches q against description, target id and actor identity", async () => {
    const byDescription = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "product Alpha" }),
    );
    expect(byDescription.items.map((row) => row.module)).toEqual(["products"]);

    const byTarget = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "prod-0001" }),
    );
    expect(byTarget.items.map((row) => row.module)).toEqual(["products"]);

    const byActorEmail = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "viewer@shopszoo" }),
    );
    expect(byActorEmail.items.map((row) => row.module)).toEqual(["customers"]);

    const byActorName = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "Activity Viewer" }),
    );
    expect(byActorName.items.map((row) => row.module)).toEqual(["customers"]);

    const noMatch = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "nobody-here" }),
    );
    expect(noMatch.items).toHaveLength(0);
  });

  it("treats regex metacharacters in q as literals", async () => {
    const weird = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "Alpha (" }),
    );
    expect(weird.items).toHaveLength(0);
  });

  it("filters by inclusive UTC day range", async () => {
    const exactDay = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ from: ymd(OLD_DAY), to: ymd(OLD_DAY) }),
    );
    expect(exactDay.meta.total).toBe(1);
    expect(exactDay.items[0].module).toBe("orders");

    const dayAfter = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ from: ymd(new Date(OLD_DAY.getTime() + DAY)) }),
    );
    // The 15-day-old row falls out; the two fresh rows remain.
    expect(dayAfter.meta.total).toBe(2);
    expect(dayAfter.items.some((row) => row.module === "orders")).toBe(false);

    const dayBefore = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ to: ymd(new Date(OLD_DAY.getTime() - DAY)) }),
    );
    expect(dayBefore.items).toHaveLength(0);
  });

  it("paginates with honest meta", async () => {
    const page1 = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ page: 1, limit: 2 }),
    );
    const page2 = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ page: 2, limit: 2 }),
    );

    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(1);
    expect(page1.meta.hasNextPage).toBe(true);
    expect(page2.meta.hasPrevPage).toBe(true);
    expect(page2.meta.hasNextPage).toBe(false);
    expect(page1.meta.total).toBe(3);
    expect(page1.items[0].module).toBe("products");
    expect(page2.items[0].module).toBe("orders");
  });

  it("combines q with the module filter", async () => {
    const combined = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "Updated customer", module: "customers" }),
    );
    expect(combined.meta.total).toBe(1);

    const contradicted = await listActivityLogs(
      listActivityLogsQuerySchema.parse({ q: "Updated customer", module: "products" }),
    );
    expect(contradicted.items).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Query schema (the route's strict parse)                             */
/* ------------------------------------------------------------------ */

describe("listActivityLogsQuerySchema", () => {
  it("applies defaults for an empty query", () => {
    const parsed = listActivityLogsQuerySchema.parse({});
    expect(parsed.page).toBe(PAGINATION.DEFAULT_PAGE);
    expect(parsed.limit).toBe(PAGINATION.DEFAULT_LIMIT);
    expect(parsed.q).toBeUndefined();
    expect(parsed.from).toBeUndefined();
  });

  it("rejects invalid params", () => {
    expect(() => listActivityLogsQuerySchema.parse({ page: "0" })).toThrow();
    expect(() => listActivityLogsQuerySchema.parse({ page: "abc" })).toThrow();
    expect(() => listActivityLogsQuerySchema.parse({ limit: "9999" })).toThrow();
    expect(() => listActivityLogsQuerySchema.parse({ from: "13-13-2026" })).toThrow();
    expect(() => listActivityLogsQuerySchema.parse({ from: "2026-13-45" })).toThrow();
    expect(() => listActivityLogsQuerySchema.parse({ to: "not-a-date" })).toThrow();
    expect(() =>
      listActivityLogsQuerySchema.parse({ action: "x".repeat(51) }),
    ).toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* Recording                                                           */
/* ------------------------------------------------------------------ */

describe("recordActivity", () => {
  it("appends a row with the actor reference", async () => {
    await ActivityLog.deleteMany({});

    await recordActivity({
      actor: fx.superAdminId,
      actorRole: "super_admin",
      action: "status_changed",
      module: "orders",
      targetId: "ord-9",
      targetModel: "Order",
      description: "Advanced order SZ-R1",
      metadata: { from: "pending", to: "confirmed" },
      ip: "10.0.0.1",
    });

    const row = await ActivityLog.findOne({ targetId: "ord-9" }).lean();
    expect(row).not.toBeNull();
    expect(String(row?.actor)).toBe(fx.superAdminId);
    expect(row?.action).toBe("status_changed");
    expect(row?.metadata).toMatchObject({ from: "pending", to: "confirmed" });
    expect(row?.createdAt).toBeInstanceOf(Date);
  });

  it("never throws — a failed audit write cannot break the caller", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      // Not a valid ObjectId: the insert fails inside recordActivity and
      // is swallowed (fire-and-forget), while the row count stays put.
      await expect(
        recordActivity({
          actor: "not-an-object-id",
          actorRole: "moderator",
          action: "updated",
          module: "products",
        }),
      ).resolves.toBeUndefined();

      expect(await ActivityLog.countDocuments({})).toBe(3);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Permission guards (the exact checks the route runs)                 */
/* ------------------------------------------------------------------ */

describe("activity-log RBAC guards", () => {
  it("lets a super admin read the trail", async () => {
    signIn(fx.superAdminId, "super_admin");
    await expect(requirePermission("activity_logs", "view")).resolves.toMatchObject({
      id: fx.superAdminId,
    });
  });

  it("lets a moderator holding activity_logs:view read it", async () => {
    signIn(fx.viewId, "moderator", "Activity Viewer");
    await expect(requirePermission("activity_logs", "view")).resolves.toMatchObject({
      id: fx.viewId,
    });
  });

  it("denies a moderator without the permission", async () => {
    signIn(fx.outsiderId, "moderator", "Products Moderator");

    const error = await rejection(requirePermission("activity_logs", "view"));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("activity_logs:view");
  });

  it("denies customers outright", async () => {
    signIn(fx.customerId, "customer", "Store Customer");

    const error = await rejection(requirePermission("activity_logs", "view"));
    expect(error.statusCode).toBe(403);
  });

  it("answers 401 for signed-out visitors", async () => {
    sessionState.user = null;

    const error = await rejection(requirePermission("activity_logs", "view"));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect(error.statusCode).toBe(401);
  });
});

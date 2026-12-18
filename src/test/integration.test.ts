import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { USER_ROLES } from "@/lib/auth/types";
import type { AuthContext } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@/lib/errors/api-error";
import { connectDB } from "@/lib/db";
import { ActivityLog } from "@/models/ActivityLog";
import { Permission } from "@/models/Permission";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { getAllPermissionKeys } from "@/lib/permissions";
import {
  authenticate,
  registerCustomer,
} from "@/services/auth.service";
import { ensurePermissionCatalog } from "@/services/permissions.service";
import { ensureBaseRoles } from "@/services/roles.service";
import {
  createModerator,
  deleteModerator,
  getModerator,
  listModerators,
  setModeratorPermissions,
  updateModerator,
} from "@/services/moderators.service";

// Integration tests run against a real database that may be remote (Atlas);
// the 5s/10s vitest defaults are tuned for a local in-memory server.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Integration tests against a real (in-memory) MongoDB instance.
 *
 * Covers the Phase 2 business rules end-to-end: registration, password
 * hashing, authentication, blocking, moderator creation, permission
 * assignment and activity logging.
 */
let mongod: MongoMemoryServer | null = null;

const superAdminActor: AuthContext = {
  id: new mongoose.Types.ObjectId().toString(),
  name: "Test Super Admin",
  email: "sa@test.local",
  role: USER_ROLES.SUPER_ADMIN,
  permissions: [],
  isBlocked: false,
};

beforeAll(async () => {
  if (process.env.TEST_MONGODB_URI) {
    // External test database (see .env.example → TEST_MONGODB_URI).
    // setup.ts already pointed MONGODB_URI at it.
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
  } else {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri("shopszoo_test");
  }

  await connectDB();

  // Tests use fixed identities, so every run starts from a clean slate.
  // Guard: never touch a database whose name doesn't look like a test DB.
  // (Document deletes rather than dropDatabase: a readWrite Atlas user may
  // lack the dropDatabase privilege.)
  const dbName = mongoose.connection.name;
  if (!/test/i.test(dbName)) {
    throw new Error(
      `Refusing to run tests against non-test database "${dbName}" — set TEST_MONGODB_URI to a *test* database.`,
    );
  }
  await Promise.all([
    User.deleteMany({}),
    Role.deleteMany({}),
    Permission.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);

  await ensureBaseRoles();
  await ensurePermissionCatalog();
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  // The connection helper caches on globalThis; clear it so a later suite
  // never reuses a connection to a stopped server.
  delete (globalThis as Record<string, unknown>)[
    "__shopszoo_mongodb_connection__"
  ];
});

describe("roles and permission catalog", () => {
  it("creates the three base roles", async () => {
    const roles = await ensureBaseRoles();

    expect(roles.size).toBe(3);
    expect(roles.has(USER_ROLES.SUPER_ADMIN)).toBe(true);
    expect(roles.has(USER_ROLES.MODERATOR)).toBe(true);
    expect(roles.has(USER_ROLES.CUSTOMER)).toBe(true);
  });

  it("syncs the permission collection with the code catalog", async () => {
    const seeded = await ensurePermissionCatalog();
    const stored = await Permission.countDocuments();

    expect(seeded).toBe(getAllPermissionKeys().length);
    expect(stored).toBe(seeded);
  });

  it("is idempotent when re-run", async () => {
    await ensureBaseRoles();
    await ensurePermissionCatalog();

    expect(await Role.countDocuments()).toBe(3);
    expect(await Permission.countDocuments()).toBe(getAllPermissionKeys().length);
  });
});

describe("customer registration", () => {
  const customer = {
    name: "Rafiq Hasan",
    email: "rafiq@example.com",
    password: "Secret123",
    phone: "01712345678",
  };

  it("creates a customer with a hashed password", async () => {
    const user = await registerCustomer(customer);

    expect(user.id).toBeTruthy();
    expect(user.email).toBe(customer.email);
    expect(user.isBlocked).toBe(false);

    const stored = await User.findById(user.id).select("+password").lean();
    expect(stored).not.toBeNull();
    expect(stored!.password).not.toBe(customer.password);
    expect(stored!.password).toMatch(/^\$2[aby]\$/);
  });

  it("never returns the password hash", async () => {
    const user = await registerCustomer({ ...customer, email: "nohash@example.com" });
    expect(user).not.toHaveProperty("password");
  });

  it("rejects a duplicate email", async () => {
    await expect(registerCustomer(customer)).rejects.toBeInstanceOf(ConflictError);
  });

  it("assigns the customer role with no permissions", async () => {
    const user = await registerCustomer({
      ...customer,
      email: "roles@example.com",
    });

    const stored = await User.findById(user.id).lean();
    const role = await Role.findById(stored!.role).lean();

    expect(role!.key).toBe(USER_ROLES.CUSTOMER);
    expect(stored!.permissions).toEqual([]);
  });

  it("gives customers no dashboard permissions", async () => {
    expect(hasPermission(USER_ROLES.CUSTOMER, [], "products", "view")).toBe(false);
  });
});

describe("authentication", () => {
  const credentials = {
    name: "Login Test",
    email: "login@example.com",
    password: "Secret123",
  };

  beforeAll(async () => {
    await registerCustomer(credentials);
  });

  it("returns the user for correct credentials", async () => {
    const user = await authenticate(credentials.email, credentials.password);

    expect(user).not.toBeNull();
    expect(user!.email).toBe(credentials.email);
    expect(user!.role).toBe(USER_ROLES.CUSTOMER);
    expect(user!.permissions).toEqual([]);
  });

  it("returns null for a wrong password", async () => {
    expect(await authenticate(credentials.email, "WrongPass1")).toBeNull();
  });

  it("returns null for an unknown email", async () => {
    expect(await authenticate("nobody@example.com", "Secret123")).toBeNull();
  });

  it("records the last login time", async () => {
    await authenticate(credentials.email, credentials.password);

    const stored = await User.findOne({ email: credentials.email }).lean();
    expect(stored!.lastLoginAt).toBeInstanceOf(Date);
  });

  it("refuses to authenticate a blocked account", async () => {
    const blockedEmail = "blocked@example.com";
    await registerCustomer({ ...credentials, email: blockedEmail });
    await User.updateOne({ email: blockedEmail }, { $set: { isBlocked: true } });

    await expect(authenticate(blockedEmail, credentials.password)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("moderator management", () => {
  const moderatorInput = {
    name: "Moderator One",
    email: "mod1@example.com",
    password: "Secret123",
    permissions: ["products:view", "orders:view"],
  };

  let moderatorId = "";

  it("creates a moderator with the granted permissions", async () => {
    const created = await createModerator(moderatorInput, superAdminActor);

    moderatorId = created.id;
    expect(created.permissions).toEqual(["orders:view", "products:view"]);

    const stored = await User.findById(moderatorId).lean();
    const role = await Role.findById(stored!.role).lean();

    expect(role!.key).toBe(USER_ROLES.MODERATOR);
    expect(stored!.password).not.toBe(moderatorInput.password);
  });

  it("rejects permission keys outside the catalog", async () => {
    await expect(
      createModerator(
        {
          ...moderatorInput,
          email: "evil@example.com",
          permissions: ["products:delete", "not_a_module:view"],
        },
        superAdminActor,
      ),
    ).rejects.toBeInstanceOf(BadRequestError);

    expect(await User.findOne({ email: "evil@example.com" })).toBeNull();
  });

  it("rejects a duplicate moderator email", async () => {
    await expect(createModerator(moderatorInput, superAdminActor)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it("grants exactly the assigned permissions", async () => {
    const moderator = await User.findById(moderatorId).lean();

    expect(hasPermission(USER_ROLES.MODERATOR, moderator!.permissions, "products", "view")).toBe(
      true,
    );
    expect(hasPermission(USER_ROLES.MODERATOR, moderator!.permissions, "products", "delete")).toBe(
      false,
    );
    expect(hasPermission(USER_ROLES.MODERATOR, moderator!.permissions, "orders", "update_status")).toBe(
      false,
    );
  });

  it("lists only moderators, with search", async () => {
    // A customer must never show up in the moderator list.
    await registerCustomer({
      name: "Moderator One",
      email: "customer-lookalike@example.com",
      password: "Secret123",
    });

    const all = await listModerators({
      page: 1,
      limit: 50,
      isBlocked: "all",
    });

    expect(all.items.length).toBeGreaterThan(0);
    expect(all.items.every((item) => item.email !== "customer-lookalike@example.com")).toBe(true);

    const searched = await listModerators({
      page: 1,
      limit: 50,
      q: "mod1@example.com",
      isBlocked: "all",
    });
    expect(searched.items).toHaveLength(1);
    expect(searched.items[0]!.email).toBe("mod1@example.com");
  });

  it("updates the permission set and writes an activity log", async () => {
    const before = await ActivityLog.countDocuments({ module: "moderators" });

    const updated = await setModeratorPermissions(
      moderatorId,
      ["coupons:view", "coupons:create"],
      superAdminActor,
    );

    expect(updated.permissions).toEqual(["coupons:create", "coupons:view"]);

    const log = await ActivityLog.findOne({
      module: "moderators",
      action: "permissions_changed",
      targetId: moderatorId,
    })
      .sort({ createdAt: -1 })
      .lean();

    expect(log).not.toBeNull();
    expect(log!.actorRole).toBe(USER_ROLES.SUPER_ADMIN);
    expect(log!.metadata).toMatchObject({
      previous: ["orders:view", "products:view"],
      permissions: ["coupons:create", "coupons:view"],
    });

    expect(await ActivityLog.countDocuments({ module: "moderators" })).toBeGreaterThan(before);
  });

  it("leaves permissions untouched when an invalid key is submitted", async () => {
    const current = await setModeratorPermissions(
      moderatorId,
      ["products:view"],
      superAdminActor,
    );

    await expect(
      setModeratorPermissions(moderatorId, ["settings:delete"], superAdminActor),
    ).rejects.toBeInstanceOf(BadRequestError);

    const after = await User.findById(moderatorId).lean();
    expect(after!.permissions).toEqual(current.permissions);
  });

  it("records creation in the activity log", async () => {
    const log = await ActivityLog.findOne({
      module: "moderators",
      action: "created",
      targetId: moderatorId,
    }).lean();

    expect(log).not.toBeNull();
    expect(log!.description).toContain("mod1@example.com");
  });

  it("finds a moderator by id and returns null for unknown ids", async () => {
    const found = await getModerator(moderatorId);
    expect(found?.email).toBe("mod1@example.com");
    expect(await getModerator("not-an-object-id")).toBeNull();
    expect(await getModerator(new mongoose.Types.ObjectId().toString())).toBeNull();
  });

  it("updates profile fields, clears the phone with an empty string and blocks", async () => {
    const named = await updateModerator(
      moderatorId,
      { name: "Moderator One Edited", phone: "01712345678" },
      superAdminActor,
    );
    expect(named.name).toBe("Moderator One Edited");
    expect(named.phone).toBe("01712345678");

    const cleared = await updateModerator(
      moderatorId,
      { phone: "" },
      superAdminActor,
    );
    expect(cleared.phone).toBeUndefined();

    const blocked = await updateModerator(
      moderatorId,
      { isBlocked: true },
      superAdminActor,
    );
    expect(blocked.isBlocked).toBe(true);

    const blockedLog = await ActivityLog.findOne({
      module: "moderators",
      action: "blocked",
      targetId: moderatorId,
    }).lean();
    expect(blockedLog).not.toBeNull();
  });

  it("deletes only moderators and records the deletion", async () => {
    const customer = await User.findOne({
      email: "customer-lookalike@example.com",
    }).lean();
    expect(customer).not.toBeNull();

    await expect(
      deleteModerator(customer!._id.toString(), superAdminActor),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await User.findById(customer!._id).lean()).not.toBeNull();

    const deleted = await deleteModerator(moderatorId, superAdminActor);
    expect(deleted.id).toBe(moderatorId);
    expect(await User.findById(moderatorId)).toBeNull();

    const log = await ActivityLog.findOne({
      module: "moderators",
      action: "deleted",
      targetId: moderatorId,
    }).lean();
    expect(log).not.toBeNull();
    expect(log!.description).toContain("mod1@example.com");

    await expect(
      deleteModerator(moderatorId, superAdminActor),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

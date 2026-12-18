import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { USER_ROLES } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { ActivityLog } from "@/models/ActivityLog";
import { StoreSetting } from "@/models/StoreSetting";
import {
  getStoreSettings,
  updateStoreSettings,
} from "@/services/settings.service";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Settings module integration tests: defaults before first save, partial
 * updates, explicit clearing and the audit log entry.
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

  await Promise.all([StoreSetting.deleteMany({}), ActivityLog.deleteMany({})]);
});

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)[
    "__shopszoo_mongodb_connection__"
  ];
});

describe("store settings", () => {
  it("returns code defaults before the first save", async () => {
    const settings = await getStoreSettings();

    expect(settings.storeName).toBe("ShopsZoo");
    expect(settings.tagline).toContain("Fashion");
    expect(settings.announcement).toBe("");
    expect(settings.updatedAt).toBeUndefined();
    expect(await StoreSetting.countDocuments()).toBe(0);
  });

  it("saves a partial update and merges defaults on first save", async () => {
    const updated = await updateStoreSettings(
      { storeName: "Zoo Store", announcement: "Eid sale live" },
      superAdminActor,
    );

    expect(updated.storeName).toBe("Zoo Store");
    expect(updated.announcement).toBe("Eid sale live");
    expect(updated.tagline).toContain("Fashion");
    expect(updated.updatedAt).toBeInstanceOf(Date);

    const stored = await StoreSetting.findOne({ key: "store" }).lean();
    expect(stored?.storeName).toBe("Zoo Store");
    expect(stored?.updatedBy?.toString()).toBe(superAdminActor.id);
    expect(await StoreSetting.countDocuments()).toBe(1);

    const log = await ActivityLog.findOne({
      module: "settings",
      action: "updated",
    }).lean();
    expect(log).not.toBeNull();
    expect(log!.metadata).toMatchObject({
      fields: ["storeName", "announcement"],
    });
  });

  it("updates only supplied fields and keeps the rest", async () => {
    const updated = await updateStoreSettings(
      { supportEmail: "support@example.com", supportPhone: "01712345678" },
      superAdminActor,
    );

    expect(updated.storeName).toBe("Zoo Store");
    expect(updated.announcement).toBe("Eid sale live");
    expect(updated.supportEmail).toBe("support@example.com");
    expect(updated.supportPhone).toBe("01712345678");
  });

  it("clears optional fields with empty strings", async () => {
    const updated = await updateStoreSettings(
      { announcement: "", supportEmail: "", supportPhone: "" },
      superAdminActor,
    );

    expect(updated.announcement).toBe("");
    expect(updated.supportEmail).toBe("");
    expect(updated.supportPhone).toBe("");
    expect(updated.storeName).toBe("Zoo Store");

    const fetched = await getStoreSettings();
    expect(fetched).toMatchObject({
      storeName: "Zoo Store",
      announcement: "",
      supportEmail: "",
      supportPhone: "",
    });
  });
});

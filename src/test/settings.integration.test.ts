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
  // This suite saves a settings row (incl. shipping/order prefix) that
  // later sequential suites assume is still at defaults — wipe it.
  await Promise.all([StoreSetting.deleteMany({}), ActivityLog.deleteMany({})]).catch(
    () => undefined,
  );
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
    expect(settings.shippingFee).toBe(60);
    expect(settings.freeShippingThreshold).toBe(5000);
    expect(settings.orderPrefix).toBe("SZ");
    expect(settings.ordersPaused).toBe(false);
    expect(settings.ordersPausedMessage).toBe("");
    expect(settings.facebookUrl).toBe("");
    expect(settings.youtubeUrl).toBe("");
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

  it("persists checkout, order prefix and social settings", async () => {
    const updated = await updateStoreSettings(
      {
        shippingFee: 120,
        freeShippingThreshold: 2500,
        orderPrefix: "ZOO",
        ordersPaused: true,
        ordersPausedMessage: "Back after Eid",
        facebookUrl: "https://facebook.com/zoostore",
        instagramUrl: "https://instagram.com/zoostore",
        twitterUrl: "https://x.com/zoostore",
        youtubeUrl: "https://youtube.com/@zoostore",
      },
      superAdminActor,
    );

    expect(updated.shippingFee).toBe(120);
    expect(updated.freeShippingThreshold).toBe(2500);
    expect(updated.orderPrefix).toBe("ZOO");
    expect(updated.ordersPaused).toBe(true);
    expect(updated.ordersPausedMessage).toBe("Back after Eid");
    expect(updated.facebookUrl).toBe("https://facebook.com/zoostore");
    expect(updated.instagramUrl).toBe("https://instagram.com/zoostore");
    expect(updated.twitterUrl).toBe("https://x.com/zoostore");
    expect(updated.youtubeUrl).toBe("https://youtube.com/@zoostore");

    const stored = await StoreSetting.findOne({ key: "store" }).lean();
    expect(stored?.shippingFee).toBe(120);
    expect(stored?.freeShippingThreshold).toBe(2500);
    expect(stored?.orderPrefix).toBe("ZOO");
    expect(stored?.ordersPaused).toBe(true);
    expect(stored?.ordersPausedMessage).toBe("Back after Eid");
  });

  it("allows free delivery with zero shipping values", async () => {
    const updated = await updateStoreSettings(
      { shippingFee: 0, freeShippingThreshold: 0 },
      superAdminActor,
    );

    expect(updated.shippingFee).toBe(0);
    expect(updated.freeShippingThreshold).toBe(0);

    const fetched = await getStoreSettings();
    expect(fetched.shippingFee).toBe(0);
    expect(fetched.freeShippingThreshold).toBe(0);
  });

  it("clears optional fields with empty strings", async () => {
    const updated = await updateStoreSettings(
      {
        announcement: "",
        supportEmail: "",
        supportPhone: "",
        ordersPaused: false,
        ordersPausedMessage: "",
        facebookUrl: "",
        instagramUrl: "",
        twitterUrl: "",
        youtubeUrl: "",
      },
      superAdminActor,
    );

    expect(updated.announcement).toBe("");
    expect(updated.supportEmail).toBe("");
    expect(updated.supportPhone).toBe("");
    expect(updated.ordersPaused).toBe(false);
    expect(updated.ordersPausedMessage).toBe("");
    expect(updated.facebookUrl).toBe("");
    expect(updated.instagramUrl).toBe("");
    expect(updated.twitterUrl).toBe("");
    expect(updated.youtubeUrl).toBe("");
    expect(updated.storeName).toBe("Zoo Store");

    const fetched = await getStoreSettings();
    expect(fetched).toMatchObject({
      storeName: "Zoo Store",
      announcement: "",
      supportEmail: "",
      supportPhone: "",
      ordersPaused: false,
      ordersPausedMessage: "",
      facebookUrl: "",
      instagramUrl: "",
      twitterUrl: "",
      youtubeUrl: "",
    });
  });
});

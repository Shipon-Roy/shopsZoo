import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import { connectDB } from "@/lib/db";
import { ApiError } from "@/lib/errors/api-error";
import type { AuthContext } from "@/lib/auth/guards";
import { createOrderSchema } from "@/lib/validations/order.schema";
import {
  addressSchema,
  changePasswordSchema,
  updateProfileSchema,
} from "@/lib/validations/account.schema";
import { ActivityLog } from "@/models/ActivityLog";
import { Cart } from "@/models/Cart";
import { Category } from "@/models/Category";
import { Counter } from "@/models/Counter";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { Role } from "@/models/Role";
import { User } from "@/models/User";
import { WishlistItem } from "@/models/WishlistItem";
import { hashPassword, verifyPassword } from "@/services/auth.service";
import {
  addAddress,
  changePassword,
  deleteAddress,
  getProfile,
  listAddresses,
  MAX_ADDRESSES,
  updateAddress,
  updateProfile,
} from "@/services/account.service";
import { addItem, getCart, type CartContext } from "@/services/cart.service";
import { placeOrder } from "@/services/orders.service";
import { addWishlistItem } from "@/services/wishlist.service";

// This suite may run against a remote test database (Atlas); allow for
// network latency that the default 5s/10s timeouts don't cover.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

/**
 * Phase 12 integration tests: customer self-service against a real
 * MongoDB.
 *
 * Four layers, all through the real code paths:
 *
 * 1. **profile** — edit name/phone, clear the phone with `""`, the email
 *    is never writable, the password hash never leaves the service;
 * 2. **password** — re-verification of the current password (400 when
 *    wrong), the new hash actually replaces the old one, and the Zod
 *    policy (length, letters+digits, must differ) holds;
 * 3. **address book** — first-is-default, default promotion/demotion on
 *    set and delete, optional-field clearing, the `MAX_ADDRESSES` cap
 *    (409) and 404 for ids outside *this* account;
 * 4. **integration** — `placeOrder` stores `district`/`area` on the
 *    order (courier routing, Phase 16), and the wishlist → cart path
 *    behind the "move to cart" button.
 *
 * Vitest runs files sequentially (vitest.config.mts) because these
 * suites share one test database when `TEST_MONGODB_URI` is set.
 */

let mongod: MongoMemoryServer | null = null;

let userId = "";
let categoryId = "";

let seq = 0;

const actor: AuthContext = {
  id: "",
  name: "Account Tester",
  email: "account@shopszoo.test",
  role: "customer",
  permissions: [],
  isBlocked: false,
};

/** Checkout-shaped address (what `placeOrder` receives). */
const shipAddress = {
  fullName: "Rahim Uddin",
  phone: "01712-345678",
  addressLine1: "12 Green Road",
  city: "Dhaka",
  district: "Dhaka",
  area: "Dhanmondi",
  country: "Bangladesh",
};

/** Book-shaped address (what the address book stores). */
function bookAddress(overrides: Record<string, unknown> = {}) {
  return addressSchema.parse({
    fullName: "Rahim Uddin",
    phone: "01712-345678",
    addressLine1: "12 Green Road",
    city: "Dhaka",
    district: "Dhaka",
    area: "Dhanmondi",
    ...overrides,
  });
}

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

/** Creates a fresh published product (placement consumes its stock). */
async function makeProduct(overrides: Record<string, unknown> = {}) {
  seq += 1;
  const doc = await Product.create({
    name: `Account Gadget ${seq}`,
    slug: `account-gadget-${seq}`,
    description: "Fixture for the account suite",
    category: categoryId,
    price: 100,
    stock: 10,
    status: "published",
    ...overrides,
  });
  return doc._id.toString();
}

/** Puts `qty` of a product into the user's cart. */
async function fillCart(lines: { product: string; qty: number }[]): Promise<void> {
  await Cart.updateOne(
    { ownerKind: "user", ownerKey: actor.id },
    {
      $set: {
        items: lines.map((line) => ({
          product: line.product,
          qty: line.qty,
          addedAt: new Date(),
        })),
      },
      $setOnInsert: { ownerKind: "user", ownerKey: actor.id },
    },
    { upsert: true },
  );
}

const cartContext: CartContext = {
  owner: null,
  guestKey: null,
  minted: false,
  merged: false,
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

  await Promise.all([
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Counter.deleteMany({}),
    Product.deleteMany({}),
    ProductImage.deleteMany({}),
    Category.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
    WishlistItem.deleteMany({}),
  ]);

  await Promise.all([Cart.init(), Order.init(), Product.init()]);

  const category = await Category.create({
    name: "Gadgets",
    slug: "gadgets",
    sortOrder: 1,
  });
  categoryId = category._id.toString();

  const role = await Role.create({ key: "customer", name: "Customer" });
  const user = await User.create({
    name: "Account Tester",
    email: "account@shopszoo.test",
    // A real bcrypt hash: the password tests verify against it.
    password: await hashPassword("OldPass123"),
    role: role._id,
  });

  userId = user._id.toString();
  actor.id = userId;
  cartContext.owner = { kind: "user", key: userId };
}, 180_000);

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)["__shopszoo_mongodb_connection__"];
});

beforeEach(async () => {
  await Promise.all([
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Counter.deleteMany({}),
    WishlistItem.deleteMany({}),
    User.updateOne({ _id: userId }, { $set: { addresses: [] } }),
  ]);
});

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

describe("profile", () => {
  it("reads the profile without ever exposing the password hash", async () => {
    const profile = await getProfile(userId);

    expect(profile.id).toBe(userId);
    expect(profile.email).toBe("account@shopszoo.test");
    expect(profile).not.toHaveProperty("password");
  });

  it("updates name and phone", async () => {
    const updated = await updateProfile(
      userId,
      { name: "Renamed Shopper", phone: "01799999999" },
      actor,
    );

    expect(updated.name).toBe("Renamed Shopper");
    expect(updated.phone).toBe("01799999999");

    const fresh = await getProfile(userId);
    expect(fresh.name).toBe("Renamed Shopper");
    expect(fresh.phone).toBe("01799999999");
  });

  it("clears the phone with an empty string but leaves it alone when absent", async () => {
    await updateProfile(userId, { phone: "01799999999" }, actor);
    await updateProfile(userId, { name: "Only Name" }, actor);

    // The absent phone must survive the name-only patch…
    expect((await getProfile(userId)).phone).toBe("01799999999");

    // …and `""` clears it.
    await updateProfile(userId, { phone: "" }, actor);
    expect((await getProfile(userId)).phone).toBeUndefined();
  });

  it("the schema rejects an empty patch, a bad phone and never carries email", () => {
    expect(updateProfileSchema.safeParse({}).success).toBe(false);
    expect(updateProfileSchema.safeParse({ name: "x" }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ phone: "call-me" }).success).toBe(false);

    // The email is stripped as an unknown key — it can never ride along.
    const parsed = updateProfileSchema.parse({ name: "Valid Name", email: "hacker@x" });
    expect(parsed).not.toHaveProperty("email");
  });

  it("answers 404 for an account that no longer exists", async () => {
    const error = await rejection(
      updateProfile(
        new mongoose.Types.ObjectId().toString(),
        { name: "Ghost" },
        actor,
      ),
    );
    expect(error.statusCode).toBe(404);
  });

  it("audits staff self-service under the moderators module", async () => {
    const staffActor: AuthContext = {
      ...actor,
      name: "Moderator Tester",
      email: "moderator@shopszoo.test",
      role: "moderator",
    };

    await ActivityLog.deleteMany({ module: "moderators" });
    await updateProfile(userId, { name: "Staff Renamed" }, staffActor);

    const log = await ActivityLog.findOne({
      module: "moderators",
      action: "updated",
      description: "Updated their own profile",
    }).lean();
    expect(log).not.toBeNull();
    expect(log?.actorRole).toBe("moderator");

    // Restore the fixture name for any later test in this file.
    await updateProfile(userId, { name: "Account Tester" }, actor);
  });
});

/* ------------------------------------------------------------------ */
/* Password                                                            */
/* ------------------------------------------------------------------ */

describe("password change", () => {
  it("verifies the current password and stores the new hash", async () => {
    const current = "OldPass123";
    const next = "NewPass456";

    await changePassword(userId, { currentPassword: current, newPassword: next }, actor);

    const user = await User.findById(userId).select("+password");
    if (!user) throw new Error("fixture user is missing");
    expect(await verifyPassword(next, user.password)).toBe(true);
    expect(await verifyPassword(current, user.password)).toBe(false);
  });

  it("rejects a wrong current password with 400 and writes nothing", async () => {
    const before = await User.findById(userId).select("+password");
    if (!before) throw new Error("fixture user is missing");

    const error = await rejection(
      changePassword(
        userId,
        { currentPassword: "NotThePass1", newPassword: "NewPass456" },
        actor,
      ),
    );
    expect(error.statusCode).toBe(400);
    expect(error.message).toContain("Current password is incorrect");

    const after = await User.findById(userId).select("+password");
    if (!after) throw new Error("fixture user is missing");
    // The stored hash is byte-identical — a failed attempt never writes.
    expect(after.password).toBe(before.password);
  });

  it("the schema enforces the shared policy and the difference rule", () => {
    expect(
      changePasswordSchema.safeParse({
        currentPassword: "OldPass123",
        newPassword: "short",
      }).success,
    ).toBe(false);
    expect(
      changePasswordSchema.safeParse({
        currentPassword: "OldPass123",
        newPassword: "lettersonly",
      }).success,
    ).toBe(false);
    expect(
      changePasswordSchema.safeParse({
        currentPassword: "SamePass1",
        newPassword: "SamePass1",
      }).success,
    ).toBe(false);
    expect(
      changePasswordSchema.safeParse({
        currentPassword: "OldPass123",
        newPassword: "NewPass456",
      }).success,
    ).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Address book                                                        */
/* ------------------------------------------------------------------ */

describe("address book", () => {
  it("makes the first saved address the default automatically", async () => {
    const addresses = await addAddress(userId, bookAddress({ isDefault: false }));

    expect(addresses).toHaveLength(1);
    expect(addresses[0].isDefault).toBe(true);
    expect(addresses[0].district).toBe("Dhaka");
    expect(addresses[0].area).toBe("Dhanmondi");
  });

  it("keeps a second address non-default until it is chosen", async () => {
    const [first] = await addAddress(userId, bookAddress());
    const withSecond = await addAddress(
      userId,
      bookAddress({ addressLine1: "45 Lake View", isDefault: false }),
    );

    expect(withSecond).toHaveLength(2);
    expect(withSecond.find((a) => a.id === first.id)?.isDefault).toBe(true);
    expect(withSecond.filter((a) => a.isDefault)).toHaveLength(1);

    const afterSet = await updateAddress(userId, withSecond[1].id, { isDefault: true });
    expect(afterSet.find((a) => a.id === withSecond[1].id)?.isDefault).toBe(true);
    expect(afterSet.find((a) => a.id === first.id)?.isDefault).toBe(false);
    expect(afterSet.filter((a) => a.isDefault)).toHaveLength(1);
  });

  it("clears optional fields with empty strings", async () => {
    const [saved] = await addAddress(
      userId,
      bookAddress({ addressLine2: "Flat B", area: "Dhanmondi", postalCode: "1207" }),
    );
    expect(saved.addressLine2).toBe("Flat B");
    expect(saved.postalCode).toBe("1207");

    const [updated] = await updateAddress(userId, saved.id, {
      addressLine2: "",
      area: "",
      postalCode: "",
    });

    expect(updated.addressLine2).toBeUndefined();
    expect(updated.area).toBeUndefined();
    expect(updated.postalCode).toBeUndefined();
    // Required fields survive an unrelated patch.
    expect(updated.district).toBe("Dhaka");
  });

  it("promotes the oldest remaining address when the default is deleted", async () => {
    const [first] = await addAddress(userId, bookAddress());
    // The list is sorted default-first, so pick the non-default row out
    // explicitly instead of trusting array position.
    const added = await addAddress(
      userId,
      bookAddress({ addressLine1: "45 Lake View" }),
    );
    const second = added.find((address) => !address.isDefault);
    if (!second) throw new Error("the second address should not be default");
    expect(first.isDefault).toBe(true);

    const afterDelete = await deleteAddress(userId, first.id);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].id).toBe(second.id);
    expect(afterDelete[0].isDefault).toBe(true);
  });

  it("leaves an empty book after deleting the last address", async () => {
    const [only] = await addAddress(userId, bookAddress());
    const afterDelete = await deleteAddress(userId, only.id);

    expect(afterDelete).toEqual([]);
    expect(await listAddresses(userId)).toEqual([]);
  });

  it(`caps the book at ${MAX_ADDRESSES} addresses with 409`, async () => {
    for (let i = 0; i < MAX_ADDRESSES; i += 1) {
      await addAddress(userId, bookAddress({ addressLine1: `House ${i}` }));
    }

    const error = await rejection(
      addAddress(userId, bookAddress({ addressLine1: "One too many" })),
    );
    expect(error.statusCode).toBe(409);
    expect(error.message).toContain(String(MAX_ADDRESSES));
    expect(await listAddresses(userId)).toHaveLength(MAX_ADDRESSES);
  });

  it("answers 404 for an address id outside this account", async () => {
    const ghostId = new mongoose.Types.ObjectId().toString();

    expect((await rejection(updateAddress(userId, ghostId, { city: "Sylhet" }))).statusCode)
      .toBe(404);
    expect((await rejection(deleteAddress(userId, ghostId))).statusCode).toBe(404);
  });

  it("the address schema requires district and applies the book defaults", () => {
    const withoutDistrict = {
      fullName: "Rahim Uddin",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
    };
    expect(addressSchema.safeParse(withoutDistrict).success).toBe(false);

    const parsed = addressSchema.parse({
      fullName: "Rahim Uddin",
      phone: "01712-345678",
      addressLine1: "12 Green Road",
      city: "Dhaka",
      district: "Dhaka",
    });
    expect(parsed.country).toBe("Bangladesh");
    expect(parsed.isDefault).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Checkout + wishlist integration                                     */
/* ------------------------------------------------------------------ */

describe("self-service integration", () => {
  it("placeOrder stores district and area on the order", async () => {
    const product = await makeProduct();
    await fillCart([{ product, qty: 1 }]);

    const order = await placeOrder(
      actor,
      createOrderSchema.parse({ shippingAddress: shipAddress }),
    );

    expect(order.shippingAddress.district).toBe("Dhaka");
    expect(order.shippingAddress.area).toBe("Dhanmondi");

    const doc = await Order.findOne({ orderNumber: order.orderNumber }).lean();
    expect(doc?.shippingAddress.district).toBe("Dhaka");
    expect(doc?.shippingAddress.area).toBe("Dhanmondi");
  });

  it("a wishlist item moves into the cart (the server path of move-to-cart)", async () => {
    const product = await makeProduct();

    const wishlist = await addWishlistItem(userId, product);
    expect(wishlist.items.map((item) => item.product)).toContain(product);

    // The "Move to cart" button is this exact sequence: add to cart,
    // then drop the wishlist row (which the view calls next).
    await addItem(cartContext, product, 1);
    const cart = await getCart(cartContext);
    expect(cart.items.map((item) => item.product)).toContain(product);
    expect(cart.totalQty).toBe(1);
  });
});

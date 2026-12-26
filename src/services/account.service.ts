import { Types } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { User, type UserAddress, type UserSchemaType } from "@/models/User";
import type {
  AddressInput,
  ChangePasswordInput,
  UpdateAddressInput,
  UpdateProfileInput,
} from "@/lib/validations/account.schema";

import { hashPassword, verifyPassword } from "./auth.service";
import { recordActivity } from "./activity-log.service";

/**
 * Customer self-service (Phase 12): profile, password and the delivery
 * address book.
 *
 * Scope is always the signed-in user — every function takes a `userId`
 * from the session, never a body-supplied id, so one customer can never
 * address another's account. The email is deliberately not editable
 * here (it is the login identity), and the password change re-verifies
 * the current password before hashing the new one with bcrypt.
 *
 * Address book rules (enforced here, not in the schema):
 * - at most `MAX_ADDRESSES` saved addresses per account;
 * - exactly zero-or-one default: the first address becomes the default,
 *   setting a new default clears the old one, and deleting the default
 *   promotes the oldest remaining address.
 */

/** Saved-address cap — keeps the embedded array bounded on the user doc. */
export const MAX_ADDRESSES = 10;

/**
 * Audit module for self-service profile/password actions: customer
 * accounts log under `customers`, staff accounts (who use the same API
 * from /dashboard/account) under `moderators`.
 */
function selfServiceModule(actor: AuthContext): "customers" | "moderators" {
  return actor.role === "customer" ? "customers" : "moderators";
}

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

export interface ProfileDTO {
  id: string;
  name: string;
  email: string;
  phone?: string;
  createdAt: Date;
  updatedAt: Date;
}

function toProfile(doc: UserSchemaType): ProfileDTO {
  return {
    id: doc._id.toString(),
    name: doc.name,
    email: doc.email,
    ...(doc.phone ? { phone: doc.phone } : {}),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/** The signed-in customer's own profile (never the password hash). */
export async function getProfile(userId: string): Promise<ProfileDTO> {
  await connectDB();

  const user = await User.findById(userId).lean();
  if (!user) throw new NotFoundError("Account");

  return toProfile(user);
}

/**
 * Updates `name` / `phone` on the caller's own account.
 *
 * `phone: ""` clears the number (the same convention as the admin
 * customer editor); an absent field is left alone. The email is not in
 * the schema, so it can never be rewritten from this path.
 */
export async function updateProfile(
  userId: string,
  input: UpdateProfileInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<ProfileDTO> {
  await connectDB();

  const user = await User.findById(userId);
  if (!user) throw new NotFoundError("Account");

  if (input.name !== undefined) user.name = input.name;
  if (input.phone !== undefined) {
    // `""` means clear; `undefined` never reaches here (the schema's
    // refine rejects an empty patch).
    user.phone = input.phone === "" ? undefined : input.phone;
  }
  await user.save();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "updated",
    module: selfServiceModule(actor),
    targetId: user._id.toString(),
    targetModel: "User",
    description: "Updated their own profile",
    metadata: {
      fields: Object.keys(input).filter(
        (key) => (input as Record<string, unknown>)[key] !== undefined,
      ),
    },
    ...meta,
  });

  return toProfile(user);
}

/**
 * Changes the caller's password after re-verifying the current one.
 *
 * Sessions are JWT cookies (Auth.js), so already-issued tokens stay
 * valid until they expire — other devices are not signed out by this
 * call. Documented as a limitation in the README.
 *
 * @throws BadRequestError when the current password is wrong.
 */
export async function changePassword(
  userId: string,
  input: ChangePasswordInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<void> {
  await connectDB();

  const user = await User.findById(userId).select("+password");
  if (!user) throw new NotFoundError("Account");

  const valid = await verifyPassword(input.currentPassword, user.password);
  if (!valid) {
    throw new BadRequestError("Current password is incorrect");
  }

  user.password = await hashPassword(input.newPassword);
  await user.save();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "password_changed",
    module: selfServiceModule(actor),
    targetId: user._id.toString(),
    targetModel: "User",
    description: "Changed their password",
    ...meta,
  });
}

/* ------------------------------------------------------------------ */
/* Address book                                                        */
/* ------------------------------------------------------------------ */

export interface AddressDTO {
  id: string;
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  district: string;
  area?: string;
  postalCode?: string;
  country: string;
  isDefault: boolean;
}

function toAddressDTO(address: UserAddress): AddressDTO {
  return {
    id: address._id.toString(),
    fullName: address.fullName,
    phone: address.phone,
    addressLine1: address.addressLine1,
    ...(address.addressLine2 ? { addressLine2: address.addressLine2 } : {}),
    city: address.city,
    district: address.district,
    ...(address.area ? { area: address.area } : {}),
    ...(address.postalCode ? { postalCode: address.postalCode } : {}),
    country: address.country,
    isDefault: address.isDefault,
  };
}

/** The caller's saved addresses, default first (then insertion order). */
export async function listAddresses(userId: string): Promise<AddressDTO[]> {
  await connectDB();

  const user = await User.findById(userId).lean();
  if (!user) throw new NotFoundError("Account");

  return [...user.addresses]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    .map(toAddressDTO);
}

/** Loads the user document for an address-book mutation. */
async function loadUser(userId: string) {
  const user = await User.findById(userId);
  if (!user) throw new NotFoundError("Account");
  return user;
}

function findAddress(user: UserSchemaType, addressId: string): UserAddress {
  const address = user.addresses.find(
    (entry) => entry._id.toString() === addressId,
  );
  if (!address) throw new NotFoundError("Address");
  return address;
}

/** Clears every `isDefault` flag except `keep`. */
function makeOnlyDefault(user: UserSchemaType, keep: UserAddress): void {
  for (const entry of user.addresses) {
    if (entry !== keep) entry.isDefault = false;
  }
  keep.isDefault = true;
}

/**
 * Saves a new address; the first one (or `isDefault: true`) becomes the
 * checkout default and clears the previous flag.
 *
 * @throws ConflictError when the book is full.
 */
export async function addAddress(
  userId: string,
  input: AddressInput,
): Promise<AddressDTO[]> {
  await connectDB();

  const user = await loadUser(userId);

  if (user.addresses.length >= MAX_ADDRESSES) {
    throw new ConflictError(
      `You can save up to ${MAX_ADDRESSES} addresses — delete one first`,
    );
  }

  const address: UserAddress = {
    _id: new Types.ObjectId(),
    fullName: input.fullName,
    phone: input.phone,
    addressLine1: input.addressLine1,
    ...(input.addressLine2 ? { addressLine2: input.addressLine2 } : {}),
    city: input.city,
    district: input.district,
    ...(input.area ? { area: input.area } : {}),
    ...(input.postalCode ? { postalCode: input.postalCode } : {}),
    country: input.country,
    isDefault: false,
  };

  user.addresses.push(address);

  // `push` casts the plain object into a fresh subdocument, so the
  // reference we must flag as default is the one now *in the array*.
  const stored = user.addresses[user.addresses.length - 1];

  // The first saved address is always the default; otherwise honour the
  // flag (and demote whoever held it).
  if (input.isDefault || user.addresses.length === 1) {
    makeOnlyDefault(user, stored);
  }

  await user.save();

  return listAddresses(userId);
}

/**
 * Patches one saved address. `undefined` leaves a field alone, `""`
 * clears an optional one (same convention as the profile patch), and
 * `isDefault: true` moves the checkout default to this address.
 */
export async function updateAddress(
  userId: string,
  addressId: string,
  input: UpdateAddressInput,
): Promise<AddressDTO[]> {
  await connectDB();

  const user = await loadUser(userId);
  const address = findAddress(user, addressId);

  if (input.fullName !== undefined) address.fullName = input.fullName;
  if (input.phone !== undefined) address.phone = input.phone;
  if (input.addressLine1 !== undefined) address.addressLine1 = input.addressLine1;
  if (input.addressLine2 !== undefined) {
    address.addressLine2 = input.addressLine2 || undefined;
  }
  if (input.city !== undefined) address.city = input.city;
  if (input.district !== undefined) address.district = input.district;
  if (input.area !== undefined) address.area = input.area || undefined;
  if (input.postalCode !== undefined) {
    address.postalCode = input.postalCode || undefined;
  }
  if (input.country !== undefined) address.country = input.country;

  if (input.isDefault === true) {
    makeOnlyDefault(user, address);
  } else if (input.isDefault === false && address.isDefault) {
    // Refusing to unset the *only* address's default: an account with
    // addresses always has a checkout default (listAddresses sorts it
    // first anyway), so keep it rather than leaving none.
    if (user.addresses.length > 1) address.isDefault = false;
  }

  await user.save();

  return listAddresses(userId);
}

/**
 * Removes a saved address. Deleting the default promotes the oldest
 * remaining address, so the account never ends up without one.
 */
export async function deleteAddress(
  userId: string,
  addressId: string,
): Promise<AddressDTO[]> {
  await connectDB();

  const user = await loadUser(userId);
  const index = user.addresses.findIndex(
    (entry) => entry._id.toString() === addressId,
  );
  if (index === -1) throw new NotFoundError("Address");

  const [removed] = user.addresses.splice(index, 1);

  if (removed.isDefault && user.addresses.length > 0) {
    user.addresses[0].isDefault = true;
  }

  await user.save();

  return listAddresses(userId);
}

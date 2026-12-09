import bcrypt from "bcryptjs";

import { USER_ROLES, type UserRole } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { ConflictError, ForbiddenError, InternalError } from "@/lib/errors/api-error";
import { toPublicUser, User, type UserSchemaType } from "@/models/User";
import { Role } from "@/models/Role";
import type { RegisterInput } from "@/lib/validations/auth.schema";
import { ensureBaseRoles } from "./roles.service";

/** bcrypt cost factor — 12 ≈ 250ms per hash on modern hardware. */
const SALT_ROUNDS = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  isBlocked: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Creates a customer account.
 *
 * @throws ConflictError when the email is already registered.
 */
export async function registerCustomer(input: RegisterInput): Promise<PublicUser> {
  await connectDB();

  const existing = await User.findOne({ email: input.email })
    .select("_id")
    .lean();
  if (existing) {
    throw new ConflictError("An account with this email already exists");
  }

  const roles = await ensureBaseRoles();
  const customerRoleId = roles.get(USER_ROLES.CUSTOMER);
  if (!customerRoleId) {
    throw new InternalError("Base roles are missing — run `npm run seed:admin`");
  }

  const password = await hashPassword(input.password);

  const user = await User.create({
    name: input.name,
    email: input.email,
    password,
    phone: input.phone,
    role: customerRoleId,
    permissions: [],
  });

  return toPublicUser(user);
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: string[];
  isBlocked: boolean;
}

/**
 * Verifies email + password.
 *
 * @returns the authenticated user, or `null` when credentials are wrong.
 * @throws ForbiddenError when the credentials are correct but the account is
 *         blocked (so the UI can explain the difference).
 */
export async function authenticate(
  email: string,
  password: string,
): Promise<AuthenticatedUser | null> {
  await connectDB();

  const user = await User.findOne({ email })
    .select("+password")
    .lean<UserSchemaType & { _id: UserSchemaType["_id"] }>();

  if (!user) return null;

  const valid = await verifyPassword(password, user.password);
  if (!valid) return null;

  if (user.isBlocked) {
    throw new ForbiddenError("This account has been blocked");
  }

  const role = await Role.findById(user.role).select("key").lean();

  if (!role) return null;

  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: role.key as UserRole,
    permissions: user.permissions ?? [],
    isBlocked: false,
  };
}

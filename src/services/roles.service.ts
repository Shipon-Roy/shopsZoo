import type { Types } from "mongoose";

import { USER_ROLES, type UserRole } from "@/lib/auth/types";
import { Role, type RoleDoc } from "@/models/Role";
import { connectDB } from "@/lib/db";

const BASE_ROLES: Array<{ key: UserRole; name: string; description: string }> = [
  {
    key: USER_ROLES.SUPER_ADMIN,
    name: "Super Admin",
    description: "Full access to every module and configuration",
  },
  {
    key: USER_ROLES.MODERATOR,
    name: "Moderator",
    description: "Access limited to explicitly assigned permissions",
  },
  {
    key: USER_ROLES.CUSTOMER,
    name: "Customer",
    description: "Storefront customer with no dashboard access",
  },
];

/**
 * Idempotently creates the three base roles and returns a key → id map.
 * Safe to call from any request; no-ops when the roles already exist.
 */
export async function ensureBaseRoles(): Promise<Map<UserRole, Types.ObjectId>> {
  await connectDB();

  for (const role of BASE_ROLES) {
    await Role.updateOne(
      { key: role.key },
      { $setOnInsert: { name: role.name, description: role.description } },
      { upsert: true },
    );
  }

  const roles = await Role.find({ key: { $in: BASE_ROLES.map((r) => r.key) } }).lean();

  const map = new Map<UserRole, Types.ObjectId>();
  for (const role of roles) {
    map.set(role.key as UserRole, role._id);
  }

  return map;
}

export async function getRoleByKey(key: UserRole): Promise<RoleDoc | null> {
  await connectDB();
  return Role.findOne({ key }).lean() as Promise<RoleDoc | null>;
}

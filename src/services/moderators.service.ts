import { Types, type QueryFilter } from "mongoose";

import { USER_ROLES } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@/lib/errors/api-error";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { PaginationMeta } from "@/types/api";
import { Permission } from "@/models/Permission";
import { Role } from "@/models/Role";
import { User, type UserSchemaType } from "@/models/User";
import type { AuthContext } from "@/lib/auth/guards";
import { recordActivity } from "./activity-log.service";
import { hashPassword } from "./auth.service";
import { validatePermissionKeys } from "./permissions.service";
import { ensureBaseRoles } from "./roles.service";
import type {
  CreateModeratorInput,
  ListModeratorsQuery,
  UpdateModeratorInput,
} from "@/lib/validations/moderator.schema";

export interface ModeratorSummary {
  id: string;
  name: string;
  email: string;
  phone?: string;
  isBlocked: boolean;
  permissions: string[];
  lastLoginAt?: Date;
  createdAt: Date;
}

function toModeratorSummary(user: {
  _id: { toString(): string };
  name: string;
  email: string;
  phone?: string;
  isBlocked: boolean;
  permissions?: string[];
  lastLoginAt?: Date;
  createdAt: Date;
}): ModeratorSummary {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone,
    isBlocked: user.isBlocked,
    permissions: user.permissions ?? [],
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}

/**
 * Lists moderators with search, status filter and pagination.
 * Always scoped to the `moderator` role — never returns customers or admins.
 */
export async function listModerators(
  query: ListModeratorsQuery,
): Promise<{ items: ModeratorSummary[]; meta: PaginationMeta }> {
  await connectDB();

  const role = await Role.findOne({ key: USER_ROLES.MODERATOR }).select("_id").lean();
  if (!role) return { items: [], meta: buildPaginationMeta(query.page, query.limit, 0) };

  const filter: QueryFilter<UserSchemaType> = { role: role._id };

  if (query.q) {
    const escaped = query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [{ name: { $regex: escaped, $options: "i" } }, { email: { $regex: escaped, $options: "i" } }];
  }

  if (query.isBlocked === "active") filter.isBlocked = false;
  if (query.isBlocked === "blocked") filter.isBlocked = true;

  const [items, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return {
    items: items.map(toModeratorSummary),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/** One moderator (metadata only), or `null` when the id is unknown / not a moderator. */
export async function getModerator(
  moderatorId: string,
): Promise<ModeratorSummary | null> {
  if (!Types.ObjectId.isValid(moderatorId)) return null;

  await connectDB();

  const moderatorRole = await Role.findOne({ key: USER_ROLES.MODERATOR })
    .select("_id")
    .lean();
  if (!moderatorRole) return null;

  const user = await User.findOne({ _id: moderatorId, role: moderatorRole._id }).lean();
  return user ? toModeratorSummary(user) : null;
}

/**
 * Permanently deletes a moderator account (Super Admin only at the route).
 *
 * Only moderator-role accounts can be removed here — customers and other
 * Super Admins are never reachable through the moderator endpoints.
 * Customer-facing order snapshots keep their own denormalised data, so
 * deleting an operator leaves no broken joins.
 */
export async function deleteModerator(
  moderatorId: string,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<{ id: string }> {
  await connectDB();

  const moderatorRole = await Role.findOne({ key: USER_ROLES.MODERATOR })
    .select("_id")
    .lean();
  if (!moderatorRole) throw new NotFoundError("Moderator");

  const user = await User.findOne({ _id: moderatorId, role: moderatorRole._id });
  if (!user) throw new NotFoundError("Moderator");

  const id = user._id.toString();
  const email = user.email;
  const permissions = [...(user.permissions ?? [])];

  await User.deleteOne({ _id: user._id });

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "deleted",
    module: "moderators",
    targetId: id,
    targetModel: "User",
    description: `Deleted moderator ${email}`,
    metadata: { email, permissions },
    ...requestMeta,
  });

  return { id };
}

/**
 * Creates a moderator account with an explicit permission set.
 *
 * @throws ConflictError on duplicate email.
 * @throws BadRequestError when a permission key is not in the catalog.
 */
export async function createModerator(
  input: CreateModeratorInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<ModeratorSummary> {
  await connectDB();

  const existing = await User.findOne({ email: input.email }).select("_id").lean();
  if (existing) {
    throw new ConflictError("An account with this email already exists");
  }

  const roles = await ensureBaseRoles();
  const moderatorRoleId = roles.get(USER_ROLES.MODERATOR);
  if (!moderatorRoleId) {
    throw new BadRequestError("Moderator role is missing");
  }

  const permissions = await validatePermissionKeys(input.permissions ?? []);
  const password = await hashPassword(input.password);

  const user = await User.create({
    name: input.name,
    email: input.email,
    password,
    phone: input.phone,
    role: moderatorRoleId,
    permissions,
  });

  const summary = toModeratorSummary(user);

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "created",
    module: "moderators",
    targetId: summary.id,
    targetModel: "User",
    description: `Created moderator ${summary.email}`,
    metadata: { permissions },
    ...requestMeta,
  });

  return summary;
}

/**
 * Replaces a moderator's permission set (the core Super Admin capability).
 *
 * @throws ForbiddenError when the target is not a moderator.
 * @throws BadRequestError when a key is not in the catalog.
 */
export async function setModeratorPermissions(
  moderatorId: string,
  keys: string[],
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<ModeratorSummary> {
  await connectDB();

  const moderatorRole = await Role.findOne({ key: USER_ROLES.MODERATOR })
    .select("_id")
    .lean();
  if (!moderatorRole) throw new NotFoundError("Moderator role");

  const user = await User.findOne({ _id: moderatorId, role: moderatorRole._id });
  if (!user) throw new NotFoundError("Moderator");

  const permissions = await validatePermissionKeys(keys);

  const previousPermissions = [...(user.permissions ?? [])];
  user.permissions = permissions;
  await user.save();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "permissions_changed",
    module: "moderators",
    targetId: user._id.toString(),
    targetModel: "User",
    description: `Updated permissions for ${user.email}`,
    metadata: { previous: previousPermissions, permissions },
    ...requestMeta,
  });

  return toModeratorSummary(user);
}

/** Updates profile fields of an existing moderator. */
export async function updateModerator(
  moderatorId: string,
  input: UpdateModeratorInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<ModeratorSummary> {
  await connectDB();

  const moderatorRole = await Role.findOne({ key: USER_ROLES.MODERATOR })
    .select("_id")
    .lean();
  if (!moderatorRole) throw new NotFoundError("Moderator role");

  const user = await User.findOne({ _id: moderatorId, role: moderatorRole._id });
  if (!user) throw new NotFoundError("Moderator");

  // Never allow locking the platform out of its last active super admin path:
  // a moderator cannot be promoted or demoted through this endpoint.
  if (input.name !== undefined) user.name = input.name;
  if (input.phone !== undefined) {
    // `""` explicitly clears the stored phone; an absent key leaves it alone.
    user.phone = input.phone.trim() ? input.phone : undefined;
  }
  if (input.isBlocked !== undefined) {
    if (input.isBlocked && user._id.toString() === actor.id) {
      throw new ForbiddenError("You cannot block your own account");
    }
    user.isBlocked = input.isBlocked;
  }
  if (input.password !== undefined) {
    user.password = await hashPassword(input.password);
  }

  await user.save();

  const changedFields = Object.entries(input)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action:
      input.isBlocked === true
        ? "blocked"
        : input.isBlocked === false
          ? "unblocked"
          : "updated",
    module: "moderators",
    targetId: user._id.toString(),
    targetModel: "User",
    description: `Updated moderator ${user.email}`,
    metadata: { fields: changedFields },
    ...requestMeta,
  });

  return toModeratorSummary(user);
}

/** Permission catalog grouped by module — for the assignment UI. */
export async function getPermissionCatalogGrouped(): Promise<
  Array<{ module: string; permissions: Array<{ action: string; key: string; description?: string }> }>
> {
  await connectDB();

  const permissions = await Permission.find({})
    .sort({ module: 1, action: 1 })
    .select("module action key description -_id")
    .lean();

  const groups = new Map<
    string,
    Array<{ action: string; key: string; description?: string }>
  >();

  for (const permission of permissions) {
    const list = groups.get(permission.module) ?? [];
    list.push({
      action: permission.action,
      key: permission.key,
      description: permission.description ?? undefined,
    });
    groups.set(permission.module, list);
  }

  return [...groups.entries()].map(([module, list]) => ({ module, permissions: list }));
}

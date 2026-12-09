import { connectDB } from "@/lib/db";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors/api-error";
import {
  hasPermission,
  type PermissionAction,
  type PermissionModule,
} from "@/lib/permissions";
import { Role } from "@/models/Role";
import { User } from "@/models/User";

import { getSessionUser } from "./session";
import type { UserRole } from "./types";

/**
 * Server-side authorization guards.
 *
 * Every protected Route Handler and server component calls one of these.
 * The database is always the source of truth for role, permissions and
 * blocked status — nothing is trusted from the client or from a stale JWT.
 */

export interface AuthContext {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /** Assigned permission keys — empty for customers and super admins alike. */
  permissions: string[];
  isBlocked: boolean;
}

/**
 * Resolves the current user against the database.
 *
 * @returns `null` when there is no valid session.
 * @throws UnauthorizedError when the account exists but has been blocked
 *         (the session must not keep working after a block).
 */
export async function loadAuthContext(): Promise<AuthContext | null> {
  const sessionUser = await getSessionUser();
  if (!sessionUser?.id) return null;

  await connectDB();

  const user = await User.findById(sessionUser.id)
    .select("name email role permissions isBlocked")
    .lean();

  if (!user) return null;

  if (user.isBlocked) {
    throw new UnauthorizedError("Your account has been blocked");
  }

  const role = await Role.findById(user.role).select("key").lean();
  if (!role) return null;

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: role.key as UserRole,
    permissions: user.permissions ?? [],
    isBlocked: false,
  };
}

/** Requires any signed-in, non-blocked user. */
export async function requireAuth(): Promise<AuthContext> {
  const context = await loadAuthContext();
  if (!context) {
    throw new UnauthorizedError();
  }
  return context;
}

/** Requires one of the listed roles (e.g. `requireRole("super_admin", "moderator")`). */
export async function requireRole(...roles: UserRole[]): Promise<AuthContext> {
  const context = await requireAuth();
  if (!roles.includes(context.role)) {
    throw new ForbiddenError("You do not have access to this area");
  }
  return context;
}

/**
 * Requires an exact `module:action` permission.
 * Super Admin passes automatically; moderators only with the assigned key.
 */
export async function requirePermission(
  module: PermissionModule,
  action: PermissionAction,
): Promise<AuthContext> {
  const context = await requireAuth();

  if (!hasPermission(context.role, context.permissions, module, action)) {
    throw new ForbiddenError(`Missing permission: ${module}:${action}`);
  }

  return context;
}

/** Non-throwing permission probe for building permission-aware navigation. */
export async function can(
  module: PermissionModule,
  action: PermissionAction,
): Promise<boolean> {
  try {
    const context = await loadAuthContext();
    if (!context) return false;
    return hasPermission(context.role, context.permissions, module, action);
  } catch {
    return false;
  }
}

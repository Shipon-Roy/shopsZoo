import type { UserRole } from "@/lib/auth/types";

/**
 * RBAC contract.
 *
 * Permissions are stored in the database (`permissions` collection) and
 * assigned to moderators by the Super Admin. Enforcement happens on the
 * server (route handlers + server components); the sidebar merely hides what
 * the server would reject anyway.
 */

/** Every protected module in the platform. */
export const PERMISSION_MODULES = [
  "products",
  "categories",
  "brands",
  "orders",
  "customers",
  "coupons",
  "courier",
  "inventory",
  "reviews",
  "notifications",
  "analytics",
  "activity_logs",
  "moderators",
  "settings",
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

/** Individual actions that may exist across modules. */
export const PERMISSION_ACTIONS = [
  "view",
  "create",
  "update",
  "delete",
  "publish",
  "update_status",
  "cancel",
  "create_shipment",
  "block",
  "manage_delivery",
  "track_shipment",
  "approve",
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/** Composite key, e.g. `products:view`. */
export type PermissionKey = `${PermissionModule}:${PermissionAction}`;

export function permissionKey(module: PermissionModule, action: PermissionAction): PermissionKey {
  return `${module}:${action}`;
}

/**
 * Pure permission check used by the server-side guards.
 *
 * - Super Admin bypasses every check by role.
 * - Customers never pass.
 * - Moderators pass only when the exact `module:action` pair was assigned.
 */
export function hasPermission(
  role: UserRole,
  assignedPermissions: readonly string[],
  module: PermissionModule,
  action: PermissionAction,
): boolean {
  if (role === "super_admin") return true;
  if (role === "customer") return false;
  return assignedPermissions.includes(permissionKey(module, action));
}

/** Which modules a moderator may *see* (used to build the sidebar). */
export function modulesAccessibleBy(
  role: UserRole,
  assignedPermissions: readonly string[],
): PermissionModule[] {
  if (role === "super_admin") return [...PERMISSION_MODULES];
  if (role === "customer") return [];

  return PERMISSION_MODULES.filter((module) =>
    assignedPermissions.some((key) => key.startsWith(`${module}:`)),
  );
}

export { PERMISSION_CATALOG, getAllPermissionEntries, getAllPermissionKeys, isAssignablePermission } from "./catalog";
export type { PermissionCatalogEntry } from "./catalog";

import type { UserRole } from "@/lib/auth/types";

/**
 * RBAC contract — skeleton for Phase 2.
 *
 * Permissions are stored in the database and assigned to moderators by the
 * Super Admin. Enforcement happens on the server (API routes + server
 * components); the sidebar merely hides what the server would reject anyway.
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

/** Actions available per module (kept aligned with the spec's RBAC matrix). */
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
 * Pure check used by `requirePermission()` in Phase 2.
 * Super Admin bypasses all checks by role; moderators only pass when the
 * exact module/action pair is present in their assigned permission list.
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

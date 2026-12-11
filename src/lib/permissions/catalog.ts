import type { PermissionAction, PermissionModule } from "./index";

/**
 * The authoritative list of permissions the Super Admin may assign.
 *
 * Every entry becomes a row in the `permissions` collection (seeded by
 * `ensurePermissionCatalog()`), and every moderator grant must reference one
 * of these keys — nothing outside this table can ever be assigned.
 */
export const PERMISSION_CATALOG: Record<PermissionModule, readonly PermissionAction[]> = {
  products: ["view", "create", "update", "delete", "publish", "approve"],
  categories: ["view", "create", "update", "delete"],
  brands: ["view", "create", "update", "delete"],
  orders: ["view", "update_status", "cancel", "create_shipment"],
  customers: ["view", "update", "block"],
  coupons: ["view", "create", "update", "delete"],
  courier: ["view", "create_shipment", "track_shipment", "manage_delivery"],
  inventory: ["view", "update"],
  reviews: ["view", "approve", "delete"],
  notifications: ["view"],
  analytics: ["view"],
  activity_logs: ["view"],
  moderators: ["view", "create", "update", "delete"],
  settings: ["view", "update"],
};

export interface PermissionCatalogEntry {
  module: PermissionModule;
  action: PermissionAction;
  key: string;
  description: string;
}

const DESCRIPTION_OVERRIDES: Partial<Record<string, string>> = {
  "orders:update_status": "Change the status of an order",
  "orders:create_shipment": "Book a courier shipment for an order",
  "orders:cancel": "Cancel an order",
  "customers:block": "Block or unblock a customer account",
  "courier:create_shipment": "Create shipments with the courier provider",
  "courier:track_shipment": "Track courier shipments",
  "courier:manage_delivery": "Handle delivery failures, returns and settlement",
  "products:publish": "Publish, unpublish and schedule products",
  "products:approve": "Approve or reject products awaiting publication",
  "reviews:approve": "Approve or reject customer reviews",
};

/** Flattened catalog rows, ready for seeding. */
export function getAllPermissionEntries(): PermissionCatalogEntry[] {
  const entries: PermissionCatalogEntry[] = [];

  for (const [module, actions] of Object.entries(PERMISSION_CATALOG)) {
    for (const action of actions) {
      const key = `${module}:${action}`;
      entries.push({
        module: module as PermissionModule,
        action,
        key,
        description: DESCRIPTION_OVERRIDES[key] ?? `Allow ${action} on ${module}`,
      });
    }
  }

  return entries;
}

/** All assignable permission keys, e.g. `["products:view", ...]`. */
export function getAllPermissionKeys(): string[] {
  return getAllPermissionEntries().map((entry) => entry.key);
}

/** True when the module/action pair is assignable at all. */
export function isAssignablePermission(
  module: string,
  action: string,
): module is PermissionModule {
  const actions = PERMISSION_CATALOG[module as PermissionModule];
  return Array.isArray(actions) && actions.includes(action as PermissionAction);
}

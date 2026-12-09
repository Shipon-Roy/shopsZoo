import { describe, expect, it } from "vitest";

import {
  PERMISSION_MODULES,
  getAllPermissionEntries,
  getAllPermissionKeys,
  isAssignablePermission,
  PERMISSION_CATALOG,
} from "./index";

describe("permission catalog", () => {
  it("covers every module declared in PERMISSION_MODULES", () => {
    const catalogModules = Object.keys(PERMISSION_CATALOG);

    for (const moduleName of PERMISSION_MODULES) {
      expect(catalogModules).toContain(moduleName);
    }
    expect(catalogModules.length).toBe(PERMISSION_MODULES.length);
  });

  it("grants at least one action to every module", () => {
    for (const [module, actions] of Object.entries(PERMISSION_CATALOG)) {
      expect(actions.length, `${module} has no actions`).toBeGreaterThan(0);
    }
  });

  it("produces unique keys", () => {
    const keys = getAllPermissionKeys();
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("matches the number of catalog entries", () => {
    expect(getAllPermissionEntries()).toHaveLength(getAllPermissionKeys().length);
  });

  it("recognises assignable permissions", () => {
    expect(isAssignablePermission("products", "view")).toBe(true);
    expect(isAssignablePermission("orders", "create_shipment")).toBe(true);
    expect(isAssignablePermission("products", "manage_delivery")).toBe(false);
    expect(isAssignablePermission("not_a_module", "view")).toBe(false);
  });

  it("includes the permission matrix required by the spec", () => {
    const keys = new Set(getAllPermissionKeys());

    // Products: view / create / update / delete
    for (const action of ["view", "create", "update", "delete"]) {
      expect(keys.has(`products:${action}`)).toBe(true);
    }

    // Orders: view / update_status / cancel / create_shipment
    for (const action of ["view", "update_status", "cancel", "create_shipment"]) {
      expect(keys.has(`orders:${action}`)).toBe(true);
    }

    // Customers: view / update / block
    for (const action of ["view", "update", "block"]) {
      expect(keys.has(`customers:${action}`)).toBe(true);
    }

    // Coupons: view / create / update / delete
    for (const action of ["view", "create", "update", "delete"]) {
      expect(keys.has(`coupons:${action}`)).toBe(true);
    }

    // Courier: view / create_shipment / track_shipment / manage_delivery
    for (const action of ["view", "create_shipment", "track_shipment", "manage_delivery"]) {
      expect(keys.has(`courier:${action}`)).toBe(true);
    }
  });
});

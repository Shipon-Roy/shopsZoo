import { describe, expect, it } from "vitest";

import { hasPermission, permissionKey, PERMISSION_MODULES } from "./index";

describe("permissionKey", () => {
  it("builds a stable composite key", () => {
    expect(permissionKey("products", "view")).toBe("products:view");
    expect(permissionKey("courier", "create_shipment")).toBe("courier:create_shipment");
  });
});

describe("hasPermission", () => {
  it("grants super admin access to every module and action", () => {
    for (const moduleName of PERMISSION_MODULES) {
      expect(hasPermission("super_admin", [], moduleName, "view")).toBe(true);
      expect(hasPermission("super_admin", [], moduleName, "delete")).toBe(true);
    }
  });

  it("denies customers all dashboard permissions", () => {
    expect(hasPermission("customer", ["products:view"], "products", "view")).toBe(false);
  });

  it("denies a moderator with no assigned permissions", () => {
    expect(hasPermission("moderator", [], "products", "view")).toBe(false);
    expect(hasPermission("moderator", [], "orders", "update_status")).toBe(false);
  });

  it("grants only the exact assigned module:action pairs", () => {
    const assigned = ["products:view", "products:update", "orders:view"];

    expect(hasPermission("moderator", assigned, "products", "view")).toBe(true);
    expect(hasPermission("moderator", assigned, "products", "update")).toBe(true);
    expect(hasPermission("moderator", assigned, "orders", "view")).toBe(true);

    // Not assigned:
    expect(hasPermission("moderator", assigned, "products", "delete")).toBe(false);
    expect(hasPermission("moderator", assigned, "products", "create")).toBe(false);
    expect(hasPermission("moderator", assigned, "orders", "cancel")).toBe(false);
    expect(hasPermission("moderator", assigned, "coupons", "create")).toBe(false);
  });

  it("does not grant a sibling action implicitly", () => {
    expect(hasPermission("moderator", ["products:view"], "products", "update")).toBe(false);
  });
});

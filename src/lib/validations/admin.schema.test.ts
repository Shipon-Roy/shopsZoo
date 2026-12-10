import { describe, expect, it } from "vitest";

import {
  createBrandSchema,
  createCategorySchema,
  createProductSchema,
  idParamSchema,
  imageParamSchema,
  listAdminProductsQuerySchema,
  listTaxonomyQuerySchema,
  parseAdminProductQuery,
  parseTaxonomyQuery,
  setProductStatusSchema,
  updateBrandSchema,
  updateCategorySchema,
  updateProductSchema,
} from "@/lib/validations/admin.schema";

/**
 * Phase 4 dashboard schema tests.
 *
 * Two behaviours matter most and are covered exhaustively here:
 *  - defaults/coercion, because the API parses JSON bodies strictly;
 *  - the lenient page-level query parsers, which must degrade *per field*
 *    so a hand-edited URL never throws away the whole filter set.
 */

const CATEGORY_ID = "65f1c0c0a1b2c3d4e5f60718";
const OTHER_ID = "65f1c0c0a1b2c3d4e5f60719";

/** Collects issue messages from any Zod `safeParse` result. */
function messages(result: unknown): string[] {
  const parsed = result as {
    success: boolean;
    error?: { issues: Array<{ message: string }> };
  };
  if (parsed.success) return [];
  return (parsed.error?.issues ?? []).map((issue) => issue.message);
}

/* ------------------------------------------------------------------ */
/* Categories & brands                                                  */
/* ------------------------------------------------------------------ */

describe("createCategorySchema", () => {
  it("applies defaults for the optional fields", () => {
    const result = createCategorySchema.parse({ name: "Electronics" });

    expect(result).toMatchObject({ name: "Electronics", isActive: true, sortOrder: 0 });
    expect(result.slug).toBeUndefined();
    expect(result.description).toBeUndefined();
  });

  it("requires and trims the name", () => {
    // A missing key and an empty box are different Zod issues: the type
    // check fires first for `undefined`, the `min(1)` message for "".
    expect(createCategorySchema.safeParse({}).success).toBe(false);
    expect(messages(createCategorySchema.safeParse({ name: "" }))).toContain("Name is required");
    expect(messages(createCategorySchema.safeParse({ name: "   " }))).toContain("Name is required");
    expect(createCategorySchema.parse({ name: "  Tv  " }).name).toBe("Tv");
  });

  it("rejects a name longer than 80 characters", () => {
    const result = createCategorySchema.safeParse({ name: "x".repeat(81) });
    expect(messages(result)).toContain("Name is too long");
  });

  it("validates the optional slug", () => {
    expect(createCategorySchema.safeParse({ name: "A", slug: "Not A Slug" }).success).toBe(false);
    expect(createCategorySchema.parse({ name: "A", slug: "valid-slug" }).slug).toBe("valid-slug");
  });

  it("coerces sortOrder from a JSON string and bounds it", () => {
    expect(createCategorySchema.parse({ name: "A", sortOrder: "5" }).sortOrder).toBe(5);
    expect(createCategorySchema.safeParse({ name: "A", sortOrder: "abc" }).success).toBe(false);
    expect(createCategorySchema.safeParse({ name: "A", sortOrder: 1001 }).success).toBe(false);
    expect(createCategorySchema.safeParse({ name: "A", sortOrder: -1001 }).success).toBe(false);
  });
});

describe("createBrandSchema", () => {
  it("applies defaults and never carries a sort order", () => {
    const result = createBrandSchema.parse({ name: "Samsung" });

    expect(result).toMatchObject({ name: "Samsung", isActive: true });
    expect("sortOrder" in result).toBe(false);
  });

  it("requires the name", () => {
    expect(createBrandSchema.safeParse({}).success).toBe(false);
    expect(messages(createBrandSchema.safeParse({ name: "" }))).toContain("Name is required");
  });
});

describe("updateCategorySchema / updateBrandSchema", () => {
  it("rejects an empty payload", () => {
    expect(messages(updateCategorySchema.safeParse({}))).toContain(
      "Provide at least one field to update",
    );
    expect(messages(updateBrandSchema.safeParse({}))).toContain(
      "Provide at least one field to update",
    );
  });

  it("accepts partial payloads and coerces sortOrder", () => {
    expect(updateCategorySchema.parse({ name: "Renamed" })).toEqual({ name: "Renamed" });
    expect(updateCategorySchema.parse({ sortOrder: "3" }).sortOrder).toBe(3);
    expect(updateBrandSchema.parse({ isActive: false })).toEqual({ isActive: false });
  });

  it("allows clearing the description with an empty string", () => {
    expect(updateCategorySchema.parse({ description: "" }).description).toBe("");
  });
});

/* ------------------------------------------------------------------ */
/* Products                                                             */
/* ------------------------------------------------------------------ */

describe("createProductSchema", () => {
  const minimal = {
    name: "Galaxy S24",
    description: "A phone.",
    category: CATEGORY_ID,
    price: 100,
  };

  it("applies defaults so a minimal payload is a valid draft", () => {
    const result = createProductSchema.parse(minimal);

    expect(result).toMatchObject({
      name: "Galaxy S24",
      status: "draft",
      stock: 0,
      tags: [],
      isFeatured: false,
    });
    expect(result.slug).toBeUndefined();
    expect(result.sku).toBeUndefined();
    expect(result.compareAtPrice).toBeUndefined();
  });

  it("requires name, description, category and price", () => {
    expect(createProductSchema.safeParse({}).success).toBe(false);
    expect(createProductSchema.safeParse({ ...minimal, category: undefined }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...minimal, price: undefined }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...minimal, description: "" }).success).toBe(false);
  });

  it("rejects a category that is not an object id", () => {
    const result = createProductSchema.safeParse({ ...minimal, category: "electronics" });
    expect(messages(result)).toContain("Invalid id format");
  });

  it("upper-cases the SKU and validates the slug", () => {
    expect(createProductSchema.parse({ ...minimal, sku: "sz-001" }).sku).toBe("SZ-001");
    expect(createProductSchema.safeParse({ ...minimal, slug: "Bad Slug" }).success).toBe(false);
  });

  it("bounds the price", () => {
    expect(messages(createProductSchema.safeParse({ ...minimal, price: -1 }))).toContain(
      "Price cannot be negative",
    );
    expect(createProductSchema.safeParse({ ...minimal, price: 100_000_001 }).success).toBe(false);
  });

  it("requires the compare-at price to be strictly higher", () => {
    const equal = createProductSchema.safeParse({ ...minimal, price: 100, compareAtPrice: 100 });
    expect(equal.success).toBe(false);
    if (!equal.success) {
      expect(equal.error.issues[0]?.path).toEqual(["compareAtPrice"]);
      expect(equal.error.issues[0]?.message).toBe(
        "Compare-at price must be higher than the selling price",
      );
    }

    expect(createProductSchema.safeParse({ ...minimal, price: 100, compareAtPrice: 150 }).success).toBe(
      true,
    );
  });

  it("validates the tag list", () => {
    expect(createProductSchema.parse({ ...minimal, tags: ["phone", "5g"] }).tags).toEqual([
      "phone",
      "5g",
    ]);
    expect(createProductSchema.safeParse({ ...minimal, tags: [""] }).success).toBe(false);
    expect(
      createProductSchema.safeParse({ ...minimal, tags: Array.from({ length: 16 }, (_, i) => `t${i}`) })
        .success,
    ).toBe(false);
  });

  it("rejects an unknown status", () => {
    expect(createProductSchema.safeParse({ ...minimal, status: "live" }).success).toBe(false);
    expect(createProductSchema.parse({ ...minimal, status: "published" }).status).toBe("published");
  });
});

describe("updateProductSchema", () => {
  it("rejects an empty payload", () => {
    const result = updateProductSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes("at least one field"))).toBe(
        true,
      );
    }
  });

  it("accepts a partial payload", () => {
    expect(updateProductSchema.parse({ name: "Renamed" })).toEqual({ name: "Renamed" });
    expect(updateProductSchema.parse({ clearBrand: true })).toEqual({ clearBrand: true });
  });

  it("rejects sending a value and its clear flag together", () => {
    const pairs = [
      [{ brand: OTHER_ID }, { clearBrand: true }, "clearBrand"],
      [{ sku: "SZ-1" }, { clearSku: true }, "clearSku"],
      [{ compareAtPrice: 50 }, { clearCompareAtPrice: true }, "clearCompareAtPrice"],
    ] as const;

    for (const [value, clear, clearKey] of pairs) {
      const result = updateProductSchema.safeParse({ ...value, ...clear });
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((entry) => entry.path[0] === clearKey);
        expect(issue?.message).toContain("Cannot send");
      }
    }
  });

  it("still requires at least one field after the cross-field checks", () => {
    expect(updateProductSchema.safeParse({ clearBrand: false }).success).toBe(true);
  });
});

describe("setProductStatusSchema", () => {
  it("accepts only the three lifecycle states", () => {
    expect(setProductStatusSchema.parse({ status: "published" }).status).toBe("published");
    expect(setProductStatusSchema.safeParse({ status: "live" }).success).toBe(false);
    expect(setProductStatusSchema.safeParse({}).success).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Route params                                                         */
/* ------------------------------------------------------------------ */

describe("route param schemas", () => {
  it("validates a product id", () => {
    expect(idParamSchema.parse({ id: CATEGORY_ID }).id).toBe(CATEGORY_ID);
    expect(idParamSchema.safeParse({ id: "nope" }).success).toBe(false);
    expect(idParamSchema.safeParse({ id: OTHER_ID.slice(0, 23) }).success).toBe(false);
  });

  it("requires both ids for an image route", () => {
    expect(imageParamSchema.safeParse({ id: CATEGORY_ID }).success).toBe(false);
    expect(
      imageParamSchema.parse({ id: CATEGORY_ID, imageId: OTHER_ID }),
    ).toEqual({ id: CATEGORY_ID, imageId: OTHER_ID });
  });
});

/* ------------------------------------------------------------------ */
/* Strict query schemas (API layer)                                     */
/* ------------------------------------------------------------------ */

describe("listAdminProductsQuerySchema", () => {
  it("applies defaults for an empty query", () => {
    expect(listAdminProductsQuerySchema.parse({})).toMatchObject({
      status: "all",
      sort: "updated",
      page: 1,
      limit: 12,
    });
  });

  it("coerces numeric fields and enforces their bounds", () => {
    const parsed = listAdminProductsQuerySchema.parse({ page: "3", limit: "50" });
    expect(parsed.page).toBe(3);
    expect(parsed.limit).toBe(50);

    expect(listAdminProductsQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
    expect(listAdminProductsQuerySchema.safeParse({ page: "0" }).success).toBe(false);
  });

  it("rejects unknown enum values", () => {
    expect(listAdminProductsQuerySchema.safeParse({ status: "archived" }).success).toBe(true);
    expect(listAdminProductsQuerySchema.safeParse({ status: "live" }).success).toBe(false);
    expect(listAdminProductsQuerySchema.safeParse({ sort: "cheapest" }).success).toBe(false);
  });
});

describe("listTaxonomyQuerySchema", () => {
  it("applies defaults and validates the status filter", () => {
    expect(listTaxonomyQuerySchema.parse({})).toMatchObject({
      status: "all",
      page: 1,
      limit: 12,
    });
    expect(listTaxonomyQuerySchema.parse({ status: "inactive" }).status).toBe("inactive");
    expect(listTaxonomyQuerySchema.safeParse({ status: "archived" }).success).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Lenient page-level query parsing                                     */
/* ------------------------------------------------------------------ */

describe("parseAdminProductQuery", () => {
  it("returns defaults for an empty query string", () => {
    expect(parseAdminProductQuery({})).toMatchObject({
      status: "all",
      sort: "updated",
      page: 1,
      limit: 12,
    });
  });

  it("keeps every valid field", () => {
    const parsed = parseAdminProductQuery({
      q: "phone",
      status: "published",
      category: "electronics",
      brand: "samsung",
      sort: "price",
      page: "2",
      limit: "24",
    });

    expect(parsed).toEqual({
      q: "phone",
      status: "published",
      category: "electronics",
      brand: "samsung",
      sort: "price",
      page: 2,
      limit: 24,
    });
  });

  it("falls back to the default per field instead of failing wholesale", () => {
    const parsed = parseAdminProductQuery({
      q: "keep-me",
      status: "bogus",
      sort: "cheapest",
      page: "0",
      limit: "abc",
    });

    // The bad fields degrade independently; the good ones survive.
    expect(parsed.q).toBe("keep-me");
    expect(parsed.status).toBe("all");
    expect(parsed.sort).toBe("updated");
    expect(parsed.page).toBe(1);
    expect(parsed.limit).toBe(12);
  });

  it("ignores unknown query keys", () => {
    expect(parseAdminProductQuery({ utm_source: "newsletter" })).toMatchObject({
      status: "all",
      page: 1,
    });
  });
});

describe("parseTaxonomyQuery", () => {
  it("returns defaults for an empty query string", () => {
    expect(parseTaxonomyQuery({})).toMatchObject({ status: "all", page: 1, limit: 12 });
  });

  it("keeps valid fields and drops invalid ones independently", () => {
    const parsed = parseTaxonomyQuery({ q: "samsung", status: "inactive", page: "abc" });

    expect(parsed.q).toBe("samsung");
    expect(parsed.status).toBe("inactive");
    expect(parsed.page).toBe(1);
    expect(parsed.limit).toBe(12);
  });
});

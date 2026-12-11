import { describe, expect, it } from "vitest";

import { buildProductFilter, buildProductSort, escapeRegex } from "@/lib/catalog/filter";
import { defaultProductQuery } from "@/lib/validations/catalog.schema";

describe("escapeRegex", () => {
  it("escapes regex metacharacters so input matches literally", () => {
    expect(escapeRegex("a.b(c)")).toBe("a\\.b\\(c\\)");
    expect(escapeRegex("50%*off")).toBe("50%\\*off");
    expect("C++".replace(new RegExp(escapeRegex("C++"), "i"), "ok")).toBe("ok");
  });
});

describe("buildProductFilter", () => {
  it("always scopes to published products", () => {
    expect(buildProductFilter(defaultProductQuery())).toEqual({
      status: "published",
    });
  });

  it("builds an $or search across name, description, sku and tags", () => {
    const query = { ...defaultProductQuery(), q: "phone" };
    const filter = buildProductFilter(query);

    expect(filter.status).toBe("published");
    expect(filter.$or).toEqual([
      { name: { $regex: "phone", $options: "i" } },
      { description: { $regex: "phone", $options: "i" } },
      { sku: { $regex: "phone", $options: "i" } },
      { tags: { $regex: "phone", $options: "i" } },
    ]);
  });

  it("escapes the search term instead of honouring regex syntax", () => {
    const query = { ...defaultProductQuery(), q: ".*" };
    const filter = buildProductFilter(query);
    const or = filter.$or as Array<{ name: { $regex: string } }>;

    expect(or[0].name.$regex).toBe("\\.\\*");
  });

  it("applies category and brand only when resolved", () => {
    expect(buildProductFilter(defaultProductQuery(), {})).not.toHaveProperty("category");
    expect(buildProductFilter(defaultProductQuery(), { categoryId: "c1" })).toMatchObject({
      category: "c1",
    });
    expect(
      buildProductFilter(defaultProductQuery(), { categoryId: "c1", brandId: "b1" }),
    ).toMatchObject({ category: "c1", brand: "b1" });
  });

  it("applies both price bounds, or just one", () => {
    const both = buildProductFilter({
      ...defaultProductQuery(),
      minPrice: 10,
      maxPrice: 50,
    });
    expect(both.price).toEqual({ $gte: 10, $lte: 50 });

    const minOnly = buildProductFilter({ ...defaultProductQuery(), minPrice: 10 });
    expect(minOnly.price).toEqual({ $gte: 10 });

    expect(buildProductFilter(defaultProductQuery())).not.toHaveProperty("price");
  });

  it("filters by minimum rating", () => {
    const filter = buildProductFilter({ ...defaultProductQuery(), minRating: 4 });
    expect(filter["rating.average"]).toEqual({ $gte: 4 });
  });

  it("applies stock and featured toggles only for 'true'", () => {
    expect(buildProductFilter({ ...defaultProductQuery(), inStock: "true" })).toMatchObject({
      stock: { $gt: 0 },
    });
    expect(buildProductFilter({ ...defaultProductQuery(), inStock: "false" })).not.toHaveProperty(
      "stock",
    );
    expect(buildProductFilter({ ...defaultProductQuery(), featured: "true" })).toMatchObject({
      isFeatured: true,
    });
    expect(
      buildProductFilter({ ...defaultProductQuery(), featured: "false" }),
    ).not.toHaveProperty("isFeatured");
  });
});

describe("buildProductSort", () => {
  it("maps every supported sort key deterministically", () => {
    expect(buildProductSort("newest")).toEqual({ createdAt: -1, _id: -1 });
    expect(buildProductSort("price_asc")).toEqual({ price: 1, _id: 1 });
    expect(buildProductSort("price_desc")).toEqual({ price: -1, _id: -1 });
    expect(buildProductSort("popular")).toEqual({
      soldCount: -1,
      createdAt: -1,
      _id: -1,
    });
  });
});

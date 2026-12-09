import { describe, expect, it } from "vitest";

import {
  defaultProductQuery,
  parseProductQuery,
  slugSchema,
} from "@/lib/validations/catalog.schema";

describe("parseProductQuery", () => {
  it("returns defaults for an empty query", () => {
    const result = parseProductQuery({});
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.data).toMatchObject({
      sort: "newest",
      page: 1,
      limit: 12,
    });
    expect(result.data.q).toBeUndefined();
  });

  it("drops empty strings instead of coercing them to 0", () => {
    const result = parseProductQuery({
      minPrice: "",
      maxPrice: "",
      minRating: "",
      page: "",
      sort: "",
      category: "",
      q: "",
    });
    expect(result.success).toBe(true);
    if (!result.success) return;

    // `maxPrice=""` must never become 0 (which would match nothing).
    expect(result.data.maxPrice).toBeUndefined();
    expect(result.data.minPrice).toBeUndefined();
    expect(result.data.category).toBeUndefined();
    expect(result.data.page).toBe(1);
    expect(result.data.sort).toBe("newest");
  });

  it("coerces numeric strings and applies bounds", () => {
    const result = parseProductQuery({
      minPrice: "100",
      maxPrice: "5000",
      page: "3",
      limit: "24",
      minRating: "4",
    });
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.data).toMatchObject({
      minPrice: 100,
      maxPrice: 5000,
      page: 3,
      limit: 24,
      minRating: 4,
    });
  });

  it("keeps the first value of repeated params", () => {
    const result = parseProductQuery({ q: ["phone", "laptop"] });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.q).toBe("phone");
  });

  it("rejects an unknown sort key", () => {
    expect(parseProductQuery({ sort: "cheapest" }).success).toBe(false);
  });

  it("rejects out-of-range pagination", () => {
    expect(parseProductQuery({ page: "0" }).success).toBe(false);
    expect(parseProductQuery({ limit: "999" }).success).toBe(false);
    expect(parseProductQuery({ page: "abc" }).success).toBe(false);
  });

  it("rejects negative prices and ratings above 5", () => {
    expect(parseProductQuery({ minPrice: "-1" }).success).toBe(false);
    expect(parseProductQuery({ minRating: "6" }).success).toBe(false);
  });

  it("rejects malformed slugs", () => {
    expect(parseProductQuery({ category: "Bad Slug!" }).success).toBe(false);
  });

  it("validates flag toggles strictly", () => {
    expect(parseProductQuery({ inStock: "yes" }).success).toBe(false);
    expect(parseProductQuery({ inStock: "true" }).success).toBe(true);
  });
});

describe("defaultProductQuery", () => {
  it("produces the same result as parsing an empty query", () => {
    const query = defaultProductQuery();
    const result = parseProductQuery({});

    expect(result.success).toBe(true);
    if (result.success) expect(query).toEqual(result.data);
    expect(query.sort).toBe("newest");
    expect(query.page).toBe(1);
    expect(query.limit).toBe(12);
  });
});

describe("slugSchema", () => {
  it("accepts lowercase hyphenated slugs", () => {
    expect(slugSchema.safeParse("home-and-kitchen").success).toBe(true);
  });

  it("normalises case and whitespace", () => {
    const result = slugSchema.safeParse("  Fashion  ");
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toBe("fashion");
  });

  it("rejects invalid slugs", () => {
    expect(slugSchema.safeParse("").success).toBe(false);
    expect(slugSchema.safeParse("two words").success).toBe(false);
    expect(slugSchema.safeParse("-edge").success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { buildQueryString, flattenSearchParams } from "@/lib/utils/query";

describe("flattenSearchParams", () => {
  it("keeps plain string values", () => {
    expect(flattenSearchParams({ q: "phone", page: "2" })).toEqual({
      q: "phone",
      page: "2",
    });
  });

  it("takes the first value of repeated params", () => {
    expect(flattenSearchParams({ q: ["a", "b"] })).toEqual({ q: "a" });
  });

  it("drops empty and undefined entries", () => {
    expect(
      flattenSearchParams({ q: "", page: undefined, brand: "samsung" }),
    ).toEqual({ brand: "samsung" });
  });
});

describe("buildQueryString", () => {
  it("applies overrides on top of the current params", () => {
    expect(buildQueryString({ q: "tv", sort: "newest" }, { sort: "price_asc" })).toBe(
      "?q=tv&sort=price_asc",
    );
  });

  it("always resets pagination unless a new page is given", () => {
    expect(buildQueryString({ page: "3", q: "tv" }, { sort: "popular" })).toBe(
      "?q=tv&sort=popular",
    );
    expect(buildQueryString({ page: "3" }, { page: "4" })).toBe("?page=4");
  });

  it("removes a key when the override is null", () => {
    expect(buildQueryString({ q: "tv", brand: "samsung" }, { brand: null })).toBe(
      "?q=tv",
    );
  });

  it("returns an empty string when nothing remains", () => {
    expect(buildQueryString({}, {})).toBe("");
  });
});

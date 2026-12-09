import { describe, expect, it } from "vitest";

import { buildPaginationMeta, parsePagination } from "./pagination";

describe("parsePagination", () => {
  it("returns defaults when no query params are supplied", () => {
    expect(parsePagination()).toEqual({ page: 1, limit: 12, skip: 0 });
  });

  it("parses valid page and limit", () => {
    expect(parsePagination({ page: "3", limit: "24" })).toEqual({
      page: 3,
      limit: 24,
      skip: 48,
    });
  });

  it("clamps limit to the maximum", () => {
    expect(parsePagination({ limit: "9999" }).limit).toBe(100);
  });

  it("falls back to defaults for invalid or negative input", () => {
    expect(parsePagination({ page: "abc" }).page).toBe(1);
    expect(parsePagination({ page: "-2" }).page).toBe(1);
    expect(parsePagination({ limit: "0" }).limit).toBe(12);
    expect(parsePagination({ limit: "-5" }).limit).toBe(12);
  });

  it("floors fractional values", () => {
    expect(parsePagination({ page: "2.9" }).page).toBe(2);
  });
});

describe("buildPaginationMeta", () => {
  it("computes total pages and navigation flags", () => {
    const meta = buildPaginationMeta(2, 10, 35);
    expect(meta).toEqual({
      page: 2,
      limit: 10,
      total: 35,
      totalPages: 4,
      hasNextPage: true,
      hasPrevPage: true,
    });
  });

  it("handles an empty result set", () => {
    const meta = buildPaginationMeta(1, 12, 0);
    expect(meta.totalPages).toBe(0);
    expect(meta.hasNextPage).toBe(false);
    expect(meta.hasPrevPage).toBe(false);
  });

  it("marks the last page correctly", () => {
    const meta = buildPaginationMeta(4, 10, 40);
    expect(meta.hasNextPage).toBe(false);
    expect(meta.hasPrevPage).toBe(true);
  });
});

import { describe, expect, it } from "vitest";

import { isSlug, slugify } from "@/lib/utils/slug";

describe("slugify", () => {
  it("lowercases and joins words with hyphens", () => {
    expect(slugify("Men's Classic Cotton Shirt")).toBe(
      "men-s-classic-cotton-shirt",
    );
  });

  it("replaces ampersands with 'and'", () => {
    expect(slugify("Home & Kitchen")).toBe("home-and-kitchen");
  });

  it("strips punctuation and collapses separators", () => {
    expect(slugify("  Weird___!!   Value??  ")).toBe("weird-value");
  });

  it("removes diacritics via NFKD", () => {
    expect(slugify("Café Crème")).toBe("cafe-creme");
  });

  it("drops leading and trailing hyphens", () => {
    expect(slugify("---hello---world---")).toBe("hello-world");
  });

  it("never returns an empty slug", () => {
    expect(slugify("!!!")).toBe("item");
    expect(slugify("")).toBe("item");
  });

  it("caps the length at 120 characters without trailing hyphen", () => {
    const slug = slugify("a".repeat(200));
    expect(slug.length).toBeLessThanOrEqual(120);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("is deterministic for identical input", () => {
    expect(slugify("Samsung Galaxy A55 5G")).toBe(slugify("Samsung Galaxy A55 5G"));
  });
});

describe("isSlug", () => {
  it("accepts slugify output", () => {
    expect(isSlug("samsung-galaxy-a55-5g")).toBe(true);
    expect(isSlug("fashion")).toBe(true);
    expect(isSlug("a1-b2")).toBe(true);
  });

  it("rejects non-slug strings", () => {
    expect(isSlug("")).toBe(false);
    expect(isSlug("Hello World")).toBe(false);
    expect(isSlug("-leading")).toBe(false);
    expect(isSlug("trailing-")).toBe(false);
    expect(isSlug("double--hyphen")).toBe(false);
    expect(isSlug("has space")).toBe(false);
  });
});

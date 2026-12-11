import { describe, expect, it } from "vitest";

import {
  createReviewSchema,
  listAdminReviewsQuerySchema,
  listReviewsQuerySchema,
  parseAdminReviewsQuery,
  parseReviewsQuery,
  reviewIdParamSchema,
  setReviewStatusSchema,
} from "./review.schema";

const VALID_ID = "64b0000000000000000000aa";

function messages(result: ReturnType<typeof createReviewSchema.safeParse>): string[] {
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.message);
}

describe("createReviewSchema", () => {
  it("accepts a rating with a short body and trims it", () => {
    const parsed = createReviewSchema.parse({
      rating: 4,
      body: "  Really good oil, will buy again.  ",
    });
    expect(parsed.rating).toBe(4);
    expect(parsed.body).toBe("Really good oil, will buy again.");
    expect(parsed.title).toBeUndefined();
  });

  it("keeps an optional title within the limit", () => {
    const parsed = createReviewSchema.parse({
      rating: 5,
      title: "  Excellent  ",
      body: "Great value for the price, packaging was solid too.",
    });
    expect(parsed.title).toBe("Excellent");
  });

  it("coerces a numeric-string rating (form data)", () => {
    expect(createReviewSchema.parse({ rating: "3", body: "Decent product overall." }).rating)
      .toBe(3);
  });

  it("rejects ratings outside 1–5 and non-integers", () => {
    for (const rating of [0, 6, -1, 2.5]) {
      const result = createReviewSchema.safeParse({ rating, body: "Fine product overall." });
      expect(result.success).toBe(false);
    }
  });

  it("requires a body of at least 10 characters", () => {
    expect(createReviewSchema.safeParse({ rating: 5, body: "too short" }).success).toBe(false);
    expect(createReviewSchema.safeParse({ rating: 5 }).success).toBe(false);
    const result = createReviewSchema.safeParse({ rating: 5, body: "ok" });
    expect(messages(result)).toContain("Please write at least 10 characters");
  });

  it("caps the body at 2000 characters", () => {
    const result = createReviewSchema.safeParse({ rating: 5, body: "x".repeat(2001) });
    expect(result.success).toBe(false);
  });

  it("never carries status, user or order keys", () => {
    // Extra keys are stripped by Zod — moderation state is server-owned.
    const parsed = createReviewSchema.parse({
      rating: 5,
      body: "Great value for the price, packaging was solid too.",
      status: "approved",
      user: "hacker",
      order: "hacker",
    });
    expect(parsed).not.toHaveProperty("status");
    expect(parsed).not.toHaveProperty("user");
    expect(parsed).not.toHaveProperty("order");
  });
});

describe("listReviewsQuerySchema", () => {
  it("defaults to newest first with the standard page size", () => {
    const parsed = listReviewsQuerySchema.parse({});
    expect(parsed.sort).toBe("newest");
    expect(parsed.page).toBe(1);
    expect(parsed.limit).toBeGreaterThan(0);
  });

  it("accepts every documented sort key and rejects others", () => {
    for (const sort of ["newest", "highest", "lowest"]) {
      expect(listReviewsQuerySchema.parse({ sort }).sort).toBe(sort);
    }
    expect(listReviewsQuerySchema.safeParse({ sort: "oldest" }).success).toBe(false);
  });

  it("coerces page and limit from the query string", () => {
    const parsed = listReviewsQuerySchema.parse({ page: "3", limit: "10" });
    expect(parsed.page).toBe(3);
    expect(parsed.limit).toBe(10);
  });
});

describe("listAdminReviewsQuerySchema", () => {
  it("defaults to all statuses", () => {
    expect(listAdminReviewsQuerySchema.parse({}).status).toBe("all");
  });

  it("accepts each moderation status and rejects invalid ones", () => {
    for (const status of ["pending", "approved", "rejected"]) {
      expect(listAdminReviewsQuerySchema.parse({ status }).status).toBe(status);
    }
    expect(listAdminReviewsQuerySchema.safeParse({ status: "spam" }).success).toBe(false);
  });
});

describe("setReviewStatusSchema", () => {
  it("accepts approved and rejected only", () => {
    expect(setReviewStatusSchema.parse({ status: "approved" }).status).toBe("approved");
    expect(setReviewStatusSchema.parse({ status: "rejected" }).status).toBe("rejected");
    // `pending` is not a moderation action — creating it would be a no-op.
    expect(setReviewStatusSchema.safeParse({ status: "pending" }).success).toBe(false);
  });

  it("keeps the optional note within the limit", () => {
    const parsed = setReviewStatusSchema.parse({ status: "rejected", note: "  Spam  " });
    expect(parsed.note).toBe("Spam");
    expect(
      setReviewStatusSchema.safeParse({ status: "rejected", note: "x".repeat(501) }).success,
    ).toBe(false);
  });
});

describe("lenient page parsers", () => {
  it("parseReviewsQuery falls back per field on bad input", () => {
    const parsed = parseReviewsQuery({ sort: "bogus", page: "abc", limit: "7" });
    expect(parsed.sort).toBe("newest"); // invalid → default
    expect(parsed.page).toBe(1); // invalid → default
    expect(parsed.limit).toBe(7); // valid → kept
  });

  it("parseReviewsQuery ignores unknown keys", () => {
    const parsed = parseReviewsQuery({ nope: "x", sort: "highest" });
    expect(parsed.sort).toBe("highest");
    expect(parsed.page).toBe(1);
  });

  it("parseAdminReviewsQuery falls back per field on bad input", () => {
    const parsed = parseAdminReviewsQuery({ status: "bogus", page: "2", q: "  oil " });
    expect(parsed.status).toBe("all");
    expect(parsed.page).toBe(2);
    expect(parsed.q).toBe("oil");
  });
});

describe("reviewIdParamSchema", () => {
  it("accepts a 24-hex id and rejects anything else", () => {
    expect(reviewIdParamSchema.parse({ id: VALID_ID }).id).toBe(VALID_ID);
    expect(reviewIdParamSchema.safeParse({ id: "not-an-id" }).success).toBe(false);
    expect(reviewIdParamSchema.safeParse({ id: "" }).success).toBe(false);
  });
});

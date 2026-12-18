import { describe, expect, it } from "vitest";

import {
  createModeratorSchema,
  updateModeratorSchema,
} from "@/lib/validations/moderator.schema";

const base = {
  name: "Moderator One",
  email: "mod1@example.com",
  password: "Secret123",
  permissions: ["products:view"],
};

describe("createModeratorSchema", () => {
  it("accepts a blank optional phone from the create form", () => {
    const result = createModeratorSchema.safeParse({ ...base, phone: "" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.phone).toBeUndefined();
  });

  it("still rejects an invalid phone", () => {
    const result = createModeratorSchema.safeParse({
      ...base,
      phone: "call me",
    });
    expect(result.success).toBe(false);
  });
});

describe("updateModeratorSchema", () => {
  it("accepts a valid phone change", () => {
    const result = updateModeratorSchema.safeParse({ phone: "01712345678" });
    expect(result.success).toBe(true);
  });

  it("accepts an empty string as an explicit phone clear", () => {
    const result = updateModeratorSchema.safeParse({ phone: "" });
    expect(result.success).toBe(true);
  });

  it("rejects an empty update object", () => {
    expect(updateModeratorSchema.safeParse({}).success).toBe(false);
  });
});

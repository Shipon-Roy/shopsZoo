import { describe, expect, it } from "vitest";

import { formatOrderNumber } from "./number";

describe("formatOrderNumber", () => {
  it("zero-pads the sequence to six digits", () => {
    expect(formatOrderNumber("SZ", 1)).toBe("SZ-000001");
    expect(formatOrderNumber("SZ", 123456)).toBe("SZ-123456");
  });

  it("uses the configured prefix and normalises its casing", () => {
    expect(formatOrderNumber("ZOO", 42)).toBe("ZOO-000042");
    expect(formatOrderNumber(" zoo ", 42)).toBe("ZOO-000042");
  });

  it("falls back to the default prefix when blank", () => {
    expect(formatOrderNumber("", 7)).toBe("SZ-000007");
    expect(formatOrderNumber("   ", 7)).toBe("SZ-000007");
  });
});

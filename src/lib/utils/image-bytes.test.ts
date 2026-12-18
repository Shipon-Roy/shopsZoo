import { describe, expect, it } from "vitest";

import { toImageBytes } from "@/lib/utils/image-bytes";

describe("toImageBytes", () => {
  it("returns the visible window of a Buffer", () => {
    const source = Buffer.from([1, 2, 3, 4]);
    expect([...toImageBytes(source)]).toEqual([1, 2, 3, 4]);
  });

  it("respects byteOffset/byteLength of a sliced typed array", () => {
    const pool = new Uint8Array([9, 8, 1, 2, 3, 7]);
    const slice = pool.subarray(2, 5);
    expect([...toImageBytes(slice)]).toEqual([1, 2, 3]);
  });

  it("unwraps a BSON Binary-like wrapper (the `.lean()` shape)", () => {
    const buffer = Buffer.from([9, 9, 5, 6, 7, 9, 9]);
    const binary = { buffer, position: 5 };
    expect([...toImageBytes(binary)]).toEqual([9, 9, 5, 6, 7]);
  });

  it("uses the full buffer when no position is present", () => {
    expect([...toImageBytes({ buffer: Buffer.from([4, 5]) })]).toEqual([4, 5]);
  });

  it("returns empty bytes for null, undefined or unrelated values", () => {
    expect(toImageBytes(null).byteLength).toBe(0);
    expect(toImageBytes(undefined).byteLength).toBe(0);
    expect(toImageBytes("not-bytes").byteLength).toBe(0);
    expect(toImageBytes({}).byteLength).toBe(0);
  });
});

/**
 * Normalises a binary field read from MongoDB into HTTP-safe bytes.
 *
 * Mongoose hydrates Buffer fields on full documents, but `.lean()` returns
 * the raw BSON `Binary` wrapper (`{ buffer, position }`) instead. Passing
 * that wrapper straight to `new Uint8Array(binary)` reads no elements and
 * silently serves a zero-byte response, so every image route funnels
 * through this helper regardless of how the row was queried.
 *
 * The returned array owns a fresh `ArrayBuffer` (not a view over a pooled
 * Buffer) so it is directly assignable to `Response`'s BodyInit type.
 */
export function toImageBytes(data: unknown) {
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return copy;
  }

  if (data && typeof data === "object") {
    const binary = data as { buffer?: unknown; position?: unknown };
    if (binary.buffer instanceof Uint8Array) {
      const length =
        typeof binary.position === "number"
          ? Math.max(0, Math.min(binary.position, binary.buffer.byteLength))
          : binary.buffer.byteLength;
      const copy = new Uint8Array(length);
      copy.set(binary.buffer.subarray(0, length));
      return copy;
    }
  }

  return new Uint8Array(0);
}

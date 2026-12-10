/** Small Mongoose/MongoDB helpers shared by the write services. */

/**
 * True when an error is MongoDB's duplicate-key error (E11000).
 *
 * Unique indexes (slug, sku) are the last line of defence against races
 * between the service's availability check and the actual insert, so write
 * services translate this into a `ConflictError` instead of a 500.
 */
export function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;

  const candidate = error as { code?: unknown; message?: unknown };
  if (candidate.code === 11000) return true;

  return (
    typeof candidate.message === "string" &&
    candidate.message.includes("E11000 duplicate key")
  );
}

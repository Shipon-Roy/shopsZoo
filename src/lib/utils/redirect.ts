/**
 * Validates a `?next=` return target after sign-in.
 *
 * Only same-origin *internal* paths are accepted: a single leading
 * slash, no protocol-relative `//host` form, no backslashes, no control
 * characters and a sane length. Anything else returns `null` so the
 * caller falls back to its role-based default — an open redirect is
 * never possible, no matter what lands in the query string.
 */
export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length > 1024) return null;

  // Control characters are rejected *before* trimming, so "/cart\n"
  // can never slip through as "/cart".
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;

  const value = raw.trim();
  if (value.length === 0) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  // Backslashes would be normalised to slashes by some browsers, which
  // turns "/\evil.com" into a protocol-relative URL.
  if (value.includes("\\")) return null;

  return value;
}

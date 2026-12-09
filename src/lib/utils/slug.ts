/**
 * URL slug helpers.
 *
 * Slugs are the public identifiers for categories, brands and products, so
 * they must be stable, lowercase and URL-safe. The same function is used by
 * the seed script and by the dashboard's create/update flows (Phase 4).
 */

const MAX_SLUG_LENGTH = 120;

/**
 * Converts any title into a URL-safe slug.
 *
 * `"Café & Wi-Fi — 2026!"` → `"cafe-and-wifi-2026"`
 *
 * @returns the slug, or `"item"` when the input yields no usable characters.
 */
export function slugify(input: string): string {
  const slug = input
    .normalize("NFKD")
    // Strip combining marks left behind by NFKD (é → e + ́).
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");

  return slug || "item";
}

/** True when a string is already a valid slug produced by `slugify`. */
export function isSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

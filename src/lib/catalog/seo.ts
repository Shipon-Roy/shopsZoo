/**
 * Per-product SEO helpers (Phase 13).
 *
 * The stored `Product.seo` block is a *full replace* on every edit: the
 * dashboard always sends the whole object, an empty box clears that key.
 * `normalizeSeo()` is the one place that turns the loose form payload
 * (empty strings, whitespace) into the sparse shape that gets persisted,
 * so the update service and the version snapshot agree byte for byte.
 */

export interface SeoFields {
  title?: string;
  description?: string;
}

/** Empty / whitespace-only values become "absent" rather than `""`. */
export function normalizeSeo(seo: SeoFields | null | undefined): SeoFields | undefined {
  const title = seo?.title?.trim() || undefined;
  const description = seo?.description?.trim() || undefined;

  if (title === undefined && description === undefined) return undefined;

  return {
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

/**
 * Metadata fallbacks: the SEO block wins when present, otherwise the
 * product's own name / description (truncated to the meta limit).
 */
export function seoTitleFor(seo: SeoFields | undefined, fallback: string): string {
  return seo?.title?.trim() || fallback;
}

export function seoDescriptionFor(
  seo: SeoFields | undefined,
  fallback: string,
  maxLength = 160,
): string {
  const description = seo?.description?.trim();
  if (description) return description;

  const trimmed = fallback.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

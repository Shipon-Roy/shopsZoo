/** Helpers for working with URL search params in server components. */

/**
 * Flattens `searchParams` from a page into a plain `Record<string, string>`
 * that can be passed to client components and re-serialised into links.
 *
 * Repeated params keep the first value; empty entries are dropped.
 */
export function flattenSearchParams(
  params: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const flat: Record<string, string> = {};

  for (const [key, value] of Object.entries(params)) {
    const normalized = Array.isArray(value) ? value[0] : value;
    if (normalized) flat[key] = normalized;
  }

  return flat;
}

/**
 * Builds a query string from the current params with overrides applied.
 * The current `page` is always dropped unless the override provides a new
 * one, because changing filters or sort must send the user back to page 1.
 */
export function buildQueryString(
  current: Record<string, string>,
  overrides: Record<string, string | null | undefined>,
): string {
  const merged: Record<string, string | null | undefined> = { ...current };
  // Changing filters or sort must send the user back to page 1.
  delete merged.page;
  Object.assign(merged, overrides);

  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) {
    if (value) searchParams.set(key, value);
  }

  const query = searchParams.toString();
  return query ? `?${query}` : "";
}

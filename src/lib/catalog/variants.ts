/**
 * Variant ↔ product invariants (Phase 13).
 *
 * A product with variants keeps its *own* `price`, `stock` and
 * `compareAtPrice` mirroring the active options, so every existing
 * listing query, price filter, sort and stock badge keeps working with
 * zero aggregation. This module is the single place that mapping is
 * defined, so the admin write path, order placement and tests all agree.
 *
 * Rules (documented in the README as a product invariant):
 *
 *  - `price`  = cheapest *active* variant (all variants when none are
 *    active, so the field never becomes 0 for a live-but-paused product);
 *  - `stock`  = sum of *active* variant stock (0 when none are active —
 *    an all-paused product is genuinely unsellable);
 *  - `compareAtPrice` = highest variant compare-at that still beats the
 *    derived price; otherwise it is dropped, because a strikethrough at
 *    or below the selling price is a lie.
 */

/** The shape this helper needs from a variant row. */
export interface DerivableVariant {
  price: number;
  compareAtPrice?: number;
  stock: number;
  isActive: boolean;
}

export interface DerivedProductFields {
  price: number;
  stock: number;
  compareAtPrice?: number;
}

/**
 * Derives the product-level money/stock fields from a variant list.
 *
 * @returns `null` for an empty list — the caller then leaves the
 *          product's own `price` / `stock` alone (single-SKU mode).
 */
export function deriveFromVariants(
  variants: readonly DerivableVariant[],
): DerivedProductFields | null {
  if (variants.length === 0) return null;

  const active = variants.filter((variant) => variant.isActive);
  // Price must stay meaningful even when every option is paused, so the
  // cheapest option of the whole list is used as the fallback.
  const priceSource = active.length > 0 ? active : variants;

  const price = priceSource.reduce(
    (min, variant) => Math.min(min, variant.price),
    Number.POSITIVE_INFINITY,
  );
  const stock = active.reduce((sum, variant) => sum + variant.stock, 0);

  const compareAtPrice = priceSource.reduce<number | undefined>(
    (max, variant) =>
      variant.compareAtPrice !== undefined && variant.compareAtPrice > (max ?? 0)
        ? variant.compareAtPrice
        : max,
    undefined,
  );

  return {
    price,
    stock,
    ...(compareAtPrice !== undefined && compareAtPrice > price
      ? { compareAtPrice }
      : {}),
  };
}

/** True when a product sells through variant options rather than a single SKU. */
export function hasActiveVariants(variants: readonly { isActive: boolean }[]): boolean {
  return variants.some((variant) => variant.isActive);
}

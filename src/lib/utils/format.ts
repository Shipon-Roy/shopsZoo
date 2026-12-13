import { CURRENCY } from "@/config/constants";

/**
 * Presentation helpers for money, discounts and stock.
 *
 * All currency rendering goes through `formatPrice()` so the symbol and
 * grouping are identical everywhere (storefront, dashboard, emails later).
 */

const priceFormatter = new Intl.NumberFormat(CURRENCY.locale, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** `1250` → `"৳1,250"` */
export function formatPrice(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) {
    return `${CURRENCY.symbol}0`;
  }
  return `${CURRENCY.symbol}${priceFormatter.format(amount)}`;
}

/**
 * Discount percentage for a sale price vs. the original price.
 * Returns `null` when there is no meaningful discount to show.
 */
export function getDiscountPercent(price: number, compareAtPrice?: number): number | null {
  if (!compareAtPrice || compareAtPrice <= price) return null;

  const percent = Math.round(((compareAtPrice - price) / compareAtPrice) * 100);
  return percent > 0 ? percent : null;
}

export interface StockState {
  inStock: boolean;
  /** Low-stock threshold used for the "only N left" hint. */
  lowStock: boolean;
  label: string;
}

/**
 * Derives the customer-facing stock label from the raw stock count.
 *
 * `threshold` is the product's own `lowStockThreshold` (Phase 13); the
 * default of 5 keeps every pre-Phase-13 call site — and every product
 * that never sets one — behaving exactly as before.
 */
export function getStockState(stock: number, threshold = 5): StockState {
  const safe = Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : 0;
  const limit = Number.isFinite(threshold) ? Math.max(0, Math.floor(threshold)) : 5;

  if (safe === 0) return { inStock: false, lowStock: false, label: "Out of stock" };
  if (limit > 0 && safe <= limit) {
    return { inStock: true, lowStock: true, label: `Only ${safe} left` };
  }
  return { inStock: true, lowStock: false, label: "In stock" };
}

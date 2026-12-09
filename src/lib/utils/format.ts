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

/** Derives the customer-facing stock label from the raw stock count. */
export function getStockState(stock: number): StockState {
  const safe = Number.isFinite(stock) ? Math.max(0, Math.floor(stock)) : 0;

  if (safe === 0) return { inStock: false, lowStock: false, label: "Out of stock" };
  if (safe <= 5) return { inStock: true, lowStock: true, label: `Only ${safe} left` };
  return { inStock: true, lowStock: false, label: "In stock" };
}

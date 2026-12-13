import { getStockState } from "@/lib/utils/format";

/**
 * Customer-facing stock label with colour coding.
 *
 * `threshold` is the product's own `lowStockThreshold` (Phase 13); when
 * omitted the shared default of 5 applies, which is what every product
 * that never sets one uses.
 */
export function StockBadge({ stock, threshold }: { stock: number; threshold?: number }) {
  const state = getStockState(stock, threshold);

  const tone = !state.inStock
    ? "text-destructive"
    : state.lowStock
      ? "text-amber-600 dark:text-amber-400"
      : "text-muted-foreground";

  return <span className={`text-xs ${tone}`}>{state.label}</span>;
}

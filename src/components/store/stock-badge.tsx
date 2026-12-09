import { getStockState } from "@/lib/utils/format";

/** Customer-facing stock label with colour coding. */
export function StockBadge({ stock }: { stock: number }) {
  const state = getStockState(stock);

  const tone = !state.inStock
    ? "text-destructive"
    : state.lowStock
      ? "text-amber-600 dark:text-amber-400"
      : "text-muted-foreground";

  return <span className={`text-xs ${tone}`}>{state.label}</span>;
}

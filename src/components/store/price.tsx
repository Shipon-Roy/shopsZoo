import { formatPrice, getDiscountPercent } from "@/lib/utils/format";

/**
 * Price display: sale price, strikethrough original and discount badge.
 * All money formatting goes through `formatPrice()` so it never diverges.
 */
export function Price({
  price,
  compareAtPrice,
  className = "",
}: {
  price: number;
  compareAtPrice?: number;
  className?: string;
}) {
  const discount = getDiscountPercent(price, compareAtPrice);

  return (
    <div className={`flex flex-wrap items-baseline gap-2 ${className}`}>
      <span className="font-semibold tabular-nums">{formatPrice(price)}</span>
      {discount !== null && compareAtPrice !== undefined ? (
        <>
          <s className="text-sm text-muted-foreground tabular-nums">
            {formatPrice(compareAtPrice)}
          </s>
          <span className="rounded bg-destructive px-1.5 py-0.5 text-xs font-medium text-destructive-foreground">
            −{discount}%
          </span>
        </>
      ) : null}
    </div>
  );
}

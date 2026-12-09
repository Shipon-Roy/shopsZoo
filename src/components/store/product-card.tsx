import Image from "next/image";
import Link from "next/link";
import { ImageIcon } from "lucide-react";

import { Price } from "@/components/store/price";
import { RatingStars } from "@/components/store/rating-stars";
import { StockBadge } from "@/components/store/stock-badge";
import type { ProductSummary } from "@/services/products.service";

/** Catalogue card used by every product grid on the storefront. */
export function ProductCard({ product }: { product: ProductSummary }) {
  const outOfStock = product.stock === 0;

  return (
    <Link
      href={`/products/${product.slug}`}
      className="group flex flex-col overflow-hidden rounded-lg border bg-card transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className="relative aspect-square overflow-hidden bg-muted">
        {product.image ? (
          <Image
            src={product.image.url}
            alt={product.image.alt}
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
            className={`object-cover transition-transform duration-300 group-hover:scale-105 ${
              outOfStock ? "opacity-60 grayscale" : ""
            }`}
          />
        ) : (
          <div
            className="flex h-full items-center justify-center text-muted-foreground"
            aria-hidden="true"
          >
            <ImageIcon className="size-10" />
          </div>
        )}

        {outOfStock ? (
          <span className="absolute top-2 left-2 rounded bg-background/90 px-2 py-0.5 text-xs font-medium text-muted-foreground">
            Out of stock
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3">
        {product.brand ? (
          <span className="text-xs text-muted-foreground">{product.brand.name}</span>
        ) : null}

        <h3 className="line-clamp-2 text-sm font-medium leading-snug">
          {product.name}
        </h3>

        <RatingStars average={product.rating.average} count={product.rating.count} />

        <div className="mt-auto flex flex-col gap-1 pt-1">
          <Price price={product.price} compareAtPrice={product.compareAtPrice} />
          <StockBadge stock={product.stock} />
        </div>
      </div>
    </Link>
  );
}

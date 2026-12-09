import { ProductCard } from "@/components/store/product-card";
import type { ProductSummary } from "@/services/products.service";

/** Responsive card grid shared by home, listing and collection pages. */
export function ProductGrid({
  products,
  className = "",
}: {
  products: ProductSummary[];
  className?: string;
}) {
  return (
    <div
      className={`grid grid-cols-2 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${className}`}
    >
      {products.map((product) => (
        <ProductCard key={product.id} product={product} />
      ))}
    </div>
  );
}

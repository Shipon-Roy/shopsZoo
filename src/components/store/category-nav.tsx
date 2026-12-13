import Link from "next/link";
import { connection } from "next/server";

import { listCategories } from "@/services/catalog.service";

/**
 * Category links in the header nav.
 *
 * Top-level categories only (Phase 13): sub-categories live on their
 * parent's page as chips, otherwise the bar would grow past the screen
 * as the taxonomy deepens.
 *
 * The DB read is deferred to request time with `connection()` so `next build`
 * never needs a database; the header shell still prerenders instantly.
 */
export async function CategoryNav() {
  await connection();

  const categories = await listCategories({ rootOnly: true });

  return (
    <nav aria-label="Categories" className="-mx-4 overflow-x-auto px-4">
      <ul className="flex w-max items-center gap-4 py-2 text-sm">
        <li>
          <Link
            href="/products"
            className="whitespace-nowrap font-medium text-foreground/80 transition-colors hover:text-foreground"
          >
            All products
          </Link>
        </li>
        {categories.map((category) => (
          <li key={category.id}>
            <Link
              href={`/categories/${category.slug}`}
              className="whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground"
            >
              {category.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

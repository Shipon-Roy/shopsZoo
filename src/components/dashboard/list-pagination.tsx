import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { PaginationMeta } from "@/types/api";

interface ListPaginationProps {
  meta: PaginationMeta;
  /** Page path, e.g. `/dashboard/products`. */
  basePath: string;
  /** Current filter params — preserved across pages (`page` is replaced). */
  params: Record<string, string | undefined>;
}

/**
 * Server-rendered pager for the dashboard tables.
 *
 * Real links (no client JS): the whole list is a normal GET request, so the
 * back button, bookmarks and "open in new tab" all behave as expected.
 */
export function ListPagination({ meta, basePath, params }: ListPaginationProps) {
  if (meta.totalPages <= 1) return null;

  const hrefFor = (page: number) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value) search.set(key, value);
    }
    search.set("page", String(page));
    return `${basePath}?${search.toString()}`;
  };

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-3 pt-4"
    >
      <p className="text-sm text-muted-foreground">
        Page {meta.page} of {meta.totalPages} · {meta.total} result
        {meta.total === 1 ? "" : "s"}
      </p>

      <div className="flex items-center gap-2">
        {meta.hasPrevPage ? (
          <Button asChild variant="outline" size="sm">
            <Link href={hrefFor(meta.page - 1)}>
              <ChevronLeft className="size-4" data-slot="icon" />
              Previous
            </Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            <ChevronLeft className="size-4" data-slot="icon" />
            Previous
          </Button>
        )}

        {meta.hasNextPage ? (
          <Button asChild variant="outline" size="sm">
            <Link href={hrefFor(meta.page + 1)}>
              Next
              <ChevronRight className="size-4" data-slot="icon" />
            </Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Next
            <ChevronRight className="size-4" data-slot="icon" />
          </Button>
        )}
      </div>
    </nav>
  );
}

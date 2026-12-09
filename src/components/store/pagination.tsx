import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { buildQueryString } from "@/lib/utils/query";
import type { PaginationMeta } from "@/types/api";

/**
 * Page navigation for listing pages.
 *
 * Server-rendered links built from the current query, so every active filter
 * survives paging. First/last pages render as plain text instead of links.
 */
export function Pagination({
  basePath,
  currentParams,
  meta,
}: {
  basePath: string;
  currentParams: Record<string, string>;
  meta: PaginationMeta;
}) {
  if (meta.totalPages <= 1) return null;

  const pageNumbers: number[] = [];
  const start = Math.max(1, meta.page - 2);
  const end = Math.min(meta.totalPages, meta.page + 2);
  for (let page = start; page <= end; page++) pageNumbers.push(page);

  const hrefFor = (page: number) =>
    `${basePath}${buildQueryString(currentParams, { page: String(page) })}`;

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-center gap-1 pt-4"
    >
      {meta.hasPrevPage ? (
        <Link
          href={hrefFor(meta.page - 1)}
          className="flex h-9 items-center gap-1 rounded-md border px-3 text-sm hover:bg-muted"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Previous
        </Link>
      ) : (
        <span
          className="flex h-9 cursor-not-allowed items-center gap-1 rounded-md border px-3 text-sm text-muted-foreground/50"
          aria-disabled="true"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Previous
        </span>
      )}

      {pageNumbers.map((page) =>
        page === meta.page ? (
          <span
            key={page}
            aria-current="page"
            className="flex h-9 min-w-9 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
          >
            {page}
          </span>
        ) : (
          <Link
            key={page}
            href={hrefFor(page)}
            className="flex h-9 min-w-9 items-center justify-center rounded-md border px-3 text-sm hover:bg-muted"
          >
            {page}
          </Link>
        ),
      )}

      {meta.hasNextPage ? (
        <Link
          href={hrefFor(meta.page + 1)}
          className="flex h-9 items-center gap-1 rounded-md border px-3 text-sm hover:bg-muted"
        >
          Next
          <ChevronRight className="size-4" aria-hidden="true" />
        </Link>
      ) : (
        <span
          className="flex h-9 cursor-not-allowed items-center gap-1 rounded-md border px-3 text-sm text-muted-foreground/50"
          aria-disabled="true"
        >
          Next
          <ChevronRight className="size-4" aria-hidden="true" />
        </span>
      )}
    </nav>
  );
}

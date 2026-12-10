import { Suspense } from "react";

import { TaxonomyList } from "@/components/dashboard/taxonomy-list";

export const metadata = { title: "Categories" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `/dashboard/categories` — create, edit, reorder and deactivate categories. */
export default function CategoriesPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading categories…</p>}>
      <TaxonomyList kind="category" searchParams={searchParams} />
    </Suspense>
  );
}

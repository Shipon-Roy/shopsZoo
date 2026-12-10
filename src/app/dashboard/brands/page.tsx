import { Suspense } from "react";

import { TaxonomyList } from "@/components/dashboard/taxonomy-list";

export const metadata = { title: "Brands" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `/dashboard/brands` — create, edit and deactivate product brands. */
export default function BrandsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading brands…</p>}>
      <TaxonomyList kind="brand" searchParams={searchParams} />
    </Suspense>
  );
}

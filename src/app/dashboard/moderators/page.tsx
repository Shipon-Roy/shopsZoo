import { Suspense } from "react";

import { ModeratorList } from "@/components/dashboard/moderator-list";

export const metadata = { title: "Moderators" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `/dashboard/moderators` — list, create, edit permissions, block and delete moderators. */
export default function ModeratorsPage({ searchParams }: PageProps) {
  return (
    <Suspense
      fallback={<p className="text-sm text-muted-foreground">Loading moderators…</p>}
    >
      <ModeratorList searchParams={searchParams} />
    </Suspense>
  );
}

import type { Metadata } from "next";

import { NotFoundView } from "@/components/store/not-found-view";

/**
 * Root 404 — rendered for URLs that match no route at all (the router
 * answers these with a real 404 status, before any streaming starts).
 */
export const metadata: Metadata = {
  title: "Page not found",
};

export default function NotFound() {
  return <NotFoundView />;
}

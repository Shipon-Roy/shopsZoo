import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { DeleteAction } from "@/components/dashboard/delete-action";
import { ListPagination } from "@/components/dashboard/list-pagination";
import { ReviewStatusBadge } from "@/components/dashboard/review-status-badge";
import { ReviewStatusControl } from "@/components/dashboard/review-status-control";
import { Stars } from "@/components/store/stars";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { REVIEW_STATUSES } from "@/config/constants";
import { checkModuleAccess } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/permissions";
import { flattenSearchParams } from "@/lib/utils/query";
import { parseAdminReviewsQuery } from "@/lib/validations/review.schema";
import { listAdminReviews } from "@/services/reviews-admin.service";

export const metadata = { title: "Reviews" };

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * `/dashboard/reviews` — the moderation queue for staff holding
 * `reviews:view`.
 *
 * Same shape as the orders table: the page defers behind Suspense
 * (request-time `searchParams` + database), query params parse
 * leniently, and a moderator without the permission sees AccessDenied
 * instead of data. Approve/reject buttons render only with
 * `reviews:approve`, delete only with `reviews:delete` — the API
 * enforces both regardless.
 */
export default function ReviewsPage({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading reviews…</p>}>
      <ReviewList searchParams={searchParams} />
    </Suspense>
  );
}

async function ReviewList({ searchParams }: PageProps) {
  const access = await checkModuleAccess("reviews", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="reviews" action="view" />;
  }

  const { actor } = access;
  const canApprove = hasPermission(actor.role, actor.permissions, "reviews", "approve");
  const canDelete = hasPermission(actor.role, actor.permissions, "reviews", "delete");

  const query = parseAdminReviewsQuery(flattenSearchParams(await searchParams));
  const { items, meta } = await listAdminReviews(query);

  const filterParams: Record<string, string | undefined> = {
    q: query.q,
    status: query.status === "all" ? undefined : query.status,
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Reviews</h1>
        <p className="text-sm text-muted-foreground">
          {meta.total} review{meta.total === 1 ? "" : "s"} in this view. New
          submissions wait in <strong>pending</strong> until moderated.
        </p>
      </header>

      <form
        method="get"
        className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <Input
          name="q"
          defaultValue={query.q ?? ""}
          placeholder="Reviewer, product or review text"
          aria-label="Search reviews"
          className="lg:col-span-2"
        />
        <NativeSelect name="status" defaultValue={query.status} aria-label="Status">
          <option value="all">All statuses</option>
          {REVIEW_STATUSES.map((status) => (
            <option key={status} value={status}>
              {status[0].toUpperCase() + status.slice(1)}
            </option>
          ))}
        </NativeSelect>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="flex-1">
            Apply
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard/reviews">Reset</Link>
          </Button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">No reviews match this view</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Adjust the filters above — customer submissions appear here for
            moderation.
          </p>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Review</th>
                    <th className="px-4 py-2.5 font-medium">Product</th>
                    <th className="px-4 py-2.5 font-medium">Reviewer</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Submitted</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b last:border-0 hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <div className="min-w-48 space-y-1">
                          <Stars value={item.rating} />
                          {item.title ? (
                            <p className="truncate font-medium">{item.title}</p>
                          ) : null}
                          <p className="line-clamp-2 text-xs text-muted-foreground">
                            {item.body}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/products/${item.product.slug}`}
                          className="hover:text-primary hover:underline"
                          target="_blank"
                        >
                          {item.product.name}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate">{item.reviewer.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {item.reviewer.email}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <ReviewStatusBadge status={item.status} />
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(item.createdAt).toLocaleDateString("en-GB")}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {canApprove ? (
                            <ReviewStatusControl
                              reviewId={item.id}
                              status={item.status}
                              canApprove={canApprove}
                              showBadge={false}
                            />
                          ) : null}
                          {canDelete ? (
                            <DeleteAction
                              path={`/admin/reviews/${item.id}`}
                              confirmMessage="Delete this review permanently? The product rating will be recalculated."
                            />
                          ) : null}
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/dashboard/reviews/${item.id}`}>View</Link>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <ListPagination
        meta={meta}
        basePath="/dashboard/reviews"
        params={filterParams}
      />
    </div>
  );
}

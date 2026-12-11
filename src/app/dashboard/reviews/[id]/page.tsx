import { ArrowLeft, MessageSquareText, ShoppingCart, Star } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { AccessDenied } from "@/components/dashboard/access-denied";
import { DeleteAction } from "@/components/dashboard/delete-action";
import { ReviewStatusControl } from "@/components/dashboard/review-status-control";
import { Stars } from "@/components/store/stars";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { checkModuleAccess } from "@/lib/auth/guards";
import { NotFoundError } from "@/lib/errors/api-error";
import { hasPermission } from "@/lib/permissions";
import { objectIdSchema } from "@/lib/validations/common";
import { getReviewAdmin } from "@/services/reviews-admin.service";

export const metadata = { title: "Review detail" };

interface PageProps {
  params: Promise<{ id: string }>;
}

/**
 * `/dashboard/reviews/[id]` — one review with the moderation control.
 *
 * Reading needs `reviews:view`; the control additionally receives
 * `reviews:approve` and delete `reviews:delete` so the buttons match
 * the permissions the status/delete APIs will enforce. An unknown id is
 * a 404 (the service throws `NotFoundError`, mapped to `notFound()`).
 */
export default function ReviewDetailPage({ params }: PageProps) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading review…</p>}>
      <ReviewDetail params={params} />
    </Suspense>
  );
}

async function ReviewDetail({ params }: PageProps) {
  const access = await checkModuleAccess("reviews", "view");
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status === "forbidden") {
    return <AccessDenied module="reviews" action="view" />;
  }

  const { actor } = access;
  const canApprove = hasPermission(actor.role, actor.permissions, "reviews", "approve");
  const canDelete = hasPermission(actor.role, actor.permissions, "reviews", "delete");

  const { id } = await params;
  // A malformed id is a 404, not a database cast error.
  if (!objectIdSchema.safeParse(id).success) notFound();

  let review;
  try {
    review = await getReviewAdmin(id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/dashboard/reviews"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" data-slot="icon" />
          All reviews
        </Link>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">
              Review by {review.reviewer.name}
            </h1>
            <span className="flex items-center gap-2">
              <Stars value={review.rating} />
              <span className="text-sm text-muted-foreground">
                {review.rating} of 5
              </span>
            </span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <ReviewStatusControl
            reviewId={review.id}
            status={review.status}
            canApprove={canApprove}
          />
          {canDelete ? (
            <DeleteAction
              path={`/admin/reviews/${review.id}`}
              confirmMessage="Delete this review permanently? The product rating will be recalculated."
              redirect="/dashboard/reviews"
            />
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <MessageSquareText className="size-4" data-slot="icon" />
                {review.title ?? "Review"}
              </CardTitle>
              <CardDescription>
                Submitted {new Date(review.createdAt).toLocaleString("en-GB")}
                {review.updatedAt.getTime() !== review.createdAt.getTime()
                  ? ` · last updated ${new Date(review.updatedAt).toLocaleString("en-GB")}`
                  : ""}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                {review.body}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Moderation</CardTitle>
              <CardDescription>
                Every change is written to the activity log. The product
                rating rollup is rebuilt from approved reviews only.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              <p className="text-muted-foreground">
                Current state: <strong className="text-foreground">{review.status}</strong>.
                Pending reviews are invisible on the storefront; approving
                publishes this review and recalculates the product&apos;s
                average rating.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Reviewer</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p className="font-medium">{review.reviewer.name}</p>
              <p className="text-muted-foreground">{review.reviewer.email}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Star className="size-4" data-slot="icon" />
                Product
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <Link
                href={`/products/${review.product.slug}`}
                className="font-medium hover:text-primary hover:underline"
                target="_blank"
              >
                {review.product.name}
              </Link>
              <p className="mt-1 text-xs text-muted-foreground">
                /products/{review.product.slug}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShoppingCart className="size-4" data-slot="icon" />
                Qualifying purchase
              </CardTitle>
              <CardDescription>
                The delivered order that made this reviewer eligible.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              {review.order ? (
                <Link
                  href={`/dashboard/orders/${review.order.id}`}
                  className="font-medium hover:text-primary hover:underline"
                >
                  {review.order.orderNumber}
                </Link>
              ) : (
                <span className="text-muted-foreground">
                  The referenced order no longer exists.
                </span>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

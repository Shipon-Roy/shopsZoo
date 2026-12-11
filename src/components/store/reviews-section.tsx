import Link from "next/link";
import { connection } from "next/server";
import { Star } from "lucide-react";

import { Pagination } from "@/components/store/pagination";
import { RatingStars } from "@/components/store/rating-stars";
import { ReviewForm } from "@/components/store/review-form";
import { Button } from "@/components/ui/button";
import { REVIEW_SORT_OPTIONS, type ReviewSort } from "@/config/constants";
import { getSessionUser } from "@/lib/auth/session";
import type { ListReviewsQuery } from "@/lib/validations/review.schema";
import {
  getReviewViewerState,
  listProductReviews,
} from "@/services/reviews.service";

/**
 * The reviews section of a product page (Phase 6).
 *
 * Server component: reads the session, the visitor's eligibility and the
 * approved-review list behind `<Suspense>` + `connection()` (cookies are
 * a dynamic API). The write form only renders for a customer with a
 * delivered order containing this product; everyone else gets the
 * honest state — sign-in prompt, "not received" notice, or the
 * moderation status of their own review.
 */

const SORT_LABELS: Record<ReviewSort, string> = {
  newest: "Newest",
  highest: "Highest rated",
  lowest: "Lowest rated",
};

function Stars({ value }: { value: number }) {
  return (
    <span className="flex" aria-label={`Rated ${value} out of 5`}>
      {Array.from({ length: 5 }, (_, index) => (
        <Star
          key={index}
          aria-hidden="true"
          className={`size-3.5 ${
            index < value
              ? "fill-amber-400 text-amber-400"
              : "text-muted-foreground/40"
          }`}
        />
      ))}
    </span>
  );
}

function formatDate(value: Date): string {
  return new Date(value).toLocaleDateString("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export async function ReviewsSection({
  product,
  query,
}: {
  product: { id: string; slug: string; rating: { average: number; count: number } };
  query: ListReviewsQuery;
}) {
  await connection();

  const user = await getSessionUser();
  const [viewer, list] = await Promise.all([
    getReviewViewerState(user?.id ?? null, product.id),
    listProductReviews(product.id, query),
  ]);

  return (
    <section
      id="reviews"
      aria-labelledby="reviews-heading"
      className="space-y-6 scroll-mt-24"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="reviews-heading" className="text-xl font-bold tracking-tight">
          Customer reviews
        </h2>
        {viewer.canReview ? (
          <a
            href="#write-review"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Write a review
          </a>
        ) : null}
      </div>

      {/* Summary — honest 0/0 reads "No reviews yet", never fake stars. */}
      {product.rating.count > 0 ? (
        <div className="flex items-center gap-4 rounded-lg border bg-card p-4">
          <div className="text-3xl font-bold tabular-nums">
            {product.rating.average.toFixed(1)}
          </div>
          <div className="space-y-1">
            <RatingStars
              average={product.rating.average}
              count={product.rating.count}
            />
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No reviews yet.</p>
      )}

      {/* Sort — a new sort resets to page 1 (plain links, no client JS). */}
      {list.meta.total > 0 ? (
        <nav aria-label="Sort reviews" className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">Sort:</span>
          {REVIEW_SORT_OPTIONS.map((option) => (
            <Link
              key={option}
              href={`/products/${product.slug}?sort=${option}`}
              aria-current={query.sort === option ? "true" : undefined}
              className={
                query.sort === option
                  ? "rounded-md border bg-muted px-2.5 py-1 font-medium"
                  : "rounded-md border px-2.5 py-1 text-muted-foreground hover:bg-muted"
              }
            >
              {SORT_LABELS[option]}
            </Link>
          ))}
        </nav>
      ) : null}

      {list.items.length > 0 ? (
        <ul className="divide-y rounded-lg border bg-card">
          {list.items.map((review) => (
            <li key={review.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Stars value={review.rating} />
                  <span className="text-sm font-medium">{review.reviewer.name}</span>
                </div>
                <time
                  dateTime={review.createdAt.toISOString()}
                  className="text-xs text-muted-foreground"
                >
                  {formatDate(review.createdAt)}
                </time>
              </div>
              {review.title ? (
                <p className="text-sm font-semibold">{review.title}</p>
              ) : null}
              <p className="text-sm leading-relaxed text-muted-foreground">
                {review.body}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          {viewer.canReview
            ? "No reviews yet — yours would be the first."
            : "No reviews yet."}
        </p>
      )}

      <Pagination
        basePath={`/products/${product.slug}`}
        currentParams={{ sort: query.sort }}
        meta={list.meta}
      />

      {/* Write area — exactly one honest state per visitor. */}
      <div id="write-review" className="scroll-mt-24">
        {viewer.canReview ? (
          <ReviewForm productSlug={product.slug} />
        ) : viewer.reviewed ? (
          <div className="rounded-lg border bg-card px-4 py-5 text-sm">
            {viewer.existingStatus === "pending" ? (
              <p className="font-medium">
                Your review is awaiting moderation.
              </p>
            ) : viewer.existingStatus === "approved" ? (
              <p className="font-medium">
                Your review is published — thanks for sharing it.
              </p>
            ) : (
              <p className="font-medium">
                Your review was not published because it did not meet our
                guidelines.
              </p>
            )}
          </div>
        ) : user ? (
          <div className="rounded-lg border border-dashed px-4 py-5 text-sm text-muted-foreground">
            Only customers who have received this product can review it.
          </div>
        ) : (
          <div className="space-y-3 rounded-lg border border-dashed px-4 py-5 text-center">
            <p className="text-sm font-medium">Sign in to write a review</p>
            <p className="text-xs text-muted-foreground">
              Reviews come from customers who actually received the product.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild size="sm">
                <Link href={`/login?next=/products/${product.slug}`}>
                  Sign in
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/register">Create account</Link>
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

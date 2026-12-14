import type { ReviewStatus } from "@/config/constants";
import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { canTransitionReview, nextReviewStatuses } from "@/lib/reviews/status";
import type {
  ListAdminReviewsQuery,
  SetReviewStatusInput,
} from "@/lib/validations/review.schema";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Review } from "@/models/Review";
import { User } from "@/models/User";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";
import { notifyUser } from "./notifications.service";
import { recomputeProductRating } from "./reviews.service";

/**
 * Admin review operations (Phase 6).
 *
 * Permissions are checked by the route (`reviews:view` to read,
 * `reviews:approve` to move a review, `reviews:delete` to remove one) —
 * this module enforces the *state machine*: transitions come from
 * `src/lib/reviews/status.ts`, and the write is a conditional update
 * (`status: <the one we read>`), so two moderators clicking at once can
 * never both win. Every moderation change rebuilds the denormalised
 * `Product.rating` rollup and appends an activity-log entry.
 *
 * The optional `note` on a status change is audit metadata only (stored
 * with the activity-log row), never written onto the review itself.
 */

export interface AdminReviewSummaryView {
  id: string;
  rating: number;
  title?: string;
  body: string;
  status: ReviewStatus;
  createdAt: Date;
  updatedAt: Date;
  /** Full contact — dashboard only; never leaves the admin API. */
  reviewer: { id: string; name: string; email: string };
  product: { id: string; name: string; slug: string };
}

export interface AdminReviewDetailView extends AdminReviewSummaryView {
  /** The delivered order that qualified the reviewer (audit trail). */
  order: { id: string; orderNumber: string } | null;
}

export interface AdminReviewListResult {
  items: AdminReviewSummaryView[];
  meta: PaginationMeta;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface ReviewDoc {
  _id: { toString(): string };
  user: { toString(): string };
  product: { toString(): string };
  rating: number;
  title?: string;
  body: string;
  status: ReviewStatus;
  createdAt: Date;
  updatedAt: Date;
}

/** Batch-loads reviewer + product labels for a page of reviews (2 queries). */
async function loadLabels(
  docs: ReviewDoc[],
): Promise<{ users: Map<string, { name: string; email: string }>; products: Map<string, { name: string; slug: string }> }> {
  const userIds = [...new Set(docs.map((doc) => doc.user.toString()))];
  const productIds = [...new Set(docs.map((doc) => doc.product.toString()))];

  const [users, products] = await Promise.all([
    userIds.length > 0
      ? User.find({ _id: { $in: userIds } }).select("name email").lean()
      : Promise.resolve([]),
    productIds.length > 0
      ? Product.find({ _id: { $in: productIds } }).select("name slug").lean()
      : Promise.resolve([]),
  ]);

  return {
    users: new Map(
      users.map((user) => [
        user._id.toString(),
        { name: user.name, email: user.email },
      ]),
    ),
    products: new Map(
      products.map((product) => [
        product._id.toString(),
        { name: product.name, slug: product.slug },
      ]),
    ),
  };
}

function toSummary(
  doc: ReviewDoc,
  labels: Awaited<ReturnType<typeof loadLabels>>,
): AdminReviewSummaryView {
  return {
    id: doc._id.toString(),
    rating: doc.rating,
    ...(doc.title ? { title: doc.title } : {}),
    body: doc.body,
    status: doc.status,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    reviewer: {
      id: doc.user.toString(),
      ...labels.users.get(doc.user.toString()) ?? { name: "Customer", email: "" },
    },
    product: {
      id: doc.product.toString(),
      ...labels.products.get(doc.product.toString()) ?? { name: "Unknown product", slug: "" },
    },
  };
}

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

/**
 * Paginated moderation queue with `q` (reviewer name/email, product
 * name/slug, title/body) and `status` filters, newest first.
 */
export async function listAdminReviews(
  query: ListAdminReviewsQuery,
): Promise<AdminReviewListResult> {
  await connectDB();

  const filter: Record<string, unknown> = {};
  if (query.status !== "all") {
    filter.status = query.status;
  }

  if (query.q) {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    // Reviewer and product are refs — their labels need pre-lookups.
    const [users, products] = await Promise.all([
      User.find({ $or: [{ name: pattern }, { email: pattern }] })
        .select("_id")
        .lean(),
      Product.find({ $or: [{ name: pattern }, { slug: pattern }] })
        .select("_id")
        .lean(),
    ]);

    const clauses: Record<string, unknown>[] = [
      { title: pattern },
      { body: pattern },
    ];
    if (users.length > 0) {
      clauses.push({ user: { $in: users.map((user) => user._id) } });
    }
    if (products.length > 0) {
      clauses.push({ product: { $in: products.map((product) => product._id) } });
    }
    filter.$or = clauses;
  }

  const [docs, total] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Review.countDocuments(filter),
  ]);

  const labels = await loadLabels(docs as unknown as ReviewDoc[]);

  return {
    items: (docs as unknown as ReviewDoc[]).map((doc) => toSummary(doc, labels)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/* ------------------------------------------------------------------ */
/* Detail                                                              */
/* ------------------------------------------------------------------ */

/** One review for the dashboard, with the qualifying order's number. */
export async function getReviewAdmin(reviewId: string): Promise<AdminReviewDetailView> {
  await connectDB();

  const doc = await Review.findById(reviewId).lean();
  if (!doc) throw new NotFoundError("Review");

  const labels = await loadLabels([doc as unknown as ReviewDoc]);
  const order = await Order.findById(doc.order).select("orderNumber").lean();

  return {
    ...toSummary(doc as unknown as ReviewDoc, labels),
    order: order
      ? { id: order._id.toString(), orderNumber: order.orderNumber }
      : null,
  };
}

/* ------------------------------------------------------------------ */
/* Status transition                                                    */
/* ------------------------------------------------------------------ */

/**
 * Moves a review through its moderation states.
 *
 * @throws BadRequestError on a no-op (already at the target) or an
 *         illegal jump, with the currently-allowed targets in `details`.
 * @throws ConflictError when a concurrent update changed the status
 *         between our read and our write (conditional update lost).
 */
export async function setReviewStatus(
  reviewId: string,
  input: SetReviewStatusInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<AdminReviewDetailView> {
  await connectDB();

  const review = await Review.findById(reviewId)
    .select("_id status product user rating")
    .lean();
  if (!review) throw new NotFoundError("Review");

  const from = review.status;
  const to = input.status;

  if (from === to) {
    throw new BadRequestError(`Review is already "${to}"`);
  }

  if (!canTransitionReview(from, to)) {
    throw new BadRequestError(
      `Cannot change review status from "${from}" to "${to}"`,
      { allowed: nextReviewStatuses(from) },
    );
  }

  const updated = await Review.findOneAndUpdate(
    // Conditional write: only applies if the status is still what we
    // read — otherwise someone else moderated it first.
    { _id: reviewId, status: from },
    { $set: { status: to } },
    { returnDocument: "after" },
  );

  if (!updated) {
    throw new ConflictError(
      "The review status changed while you were updating it — reload and try again",
    );
  }

  // The rollup only counts approved rows — rebuild it either way.
  await recomputeProductRating(review.product.toString());

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "status_changed",
    module: "reviews",
    targetId: reviewId,
    targetModel: "Review",
    description: `Review ${reviewId}: ${from} → ${to}`,
    metadata: { from, to, note: input.note },
    ...meta,
  });

  // Phase 15: the author hears the verdict in their own inbox — a
  // storefront link to the product the review belongs to (customers
  // have no dashboard). Only the publish/reject decisions speak to the
  // author; intermediate moves are moderation plumbing.
  if (to === "approved" || to === "rejected") {
    const product = await Product.findById(review.product)
      .select("name slug")
      .lean();

    await notifyUser(review.user.toString(), {
      type: to === "approved" ? "review_approved" : "review_rejected",
      title:
        to === "approved"
          ? "Your review is live"
          : "Your review wasn't published",
      body:
        to === "approved"
          ? `Your ${review.rating}-star review for ${product?.name ?? "a product"} is now visible to other shoppers.`
          : `Your ${review.rating}-star review for ${product?.name ?? "a product"} was rejected by our moderators.`,
      link: product ? `/products/${product.slug}` : "/account/notifications",
      metadata: {
        reviewId,
        productId: review.product.toString(),
        status: to,
      },
    });
  }

  return getReviewAdmin(reviewId);
}

/* ------------------------------------------------------------------ */
/* Delete                                                              */
/* ------------------------------------------------------------------ */

/** Removes a review and rebuilds the product rollup it fed. */
export async function deleteReview(
  reviewId: string,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<{ id: string }> {
  await connectDB();

  const review = await Review.findById(reviewId)
    .select("_id product rating")
    .lean();
  if (!review) throw new NotFoundError("Review");

  await Review.deleteOne({ _id: reviewId });

  await recomputeProductRating(review.product.toString());

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "deleted",
    module: "reviews",
    targetId: reviewId,
    targetModel: "Review",
    description: `Deleted ${review.rating}-star review ${reviewId}`,
    metadata: { rating: review.rating },
    ...meta,
  });

  return { id: reviewId };
}

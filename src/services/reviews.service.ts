import { Types } from "mongoose";

import type { ReviewSort, ReviewStatus } from "@/config/constants";
import { connectDB } from "@/lib/db";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors/api-error";
import type { CreateReviewInput, ListReviewsQuery } from "@/lib/validations/review.schema";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import type { PaginationMeta } from "@/types/api";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Review } from "@/models/Review";
import { User } from "@/models/User";

import { notifyStaff } from "./notifications.service";

/**
 * Review service (Phase 6).
 *
 * Two hard rules run server-side on every write:
 * - **eligibility** — only a customer with a `delivered` order that
 *   contains the product may review it (the stored `order` id keeps that
 *   claim auditable);
 * - **one per customer per product** — the unique `{ user, product }`
 *   index is the duplicate guard (409, including lost races).
 *
 * New reviews start `pending` and count towards nothing. The public list
 * only ever returns `approved` rows; `recomputeProductRating()` rebuilds
 * the denormalised `Product.rating` rollup from approved reviews after
 * every moderation change.
 */

export interface ReviewView {
  id: string;
  rating: number;
  title?: string;
  body: string;
  status: ReviewStatus;
  createdAt: Date;
  /** Display name only — reviewer emails never leave the server. */
  reviewer: { name: string };
}

export interface ReviewListResult {
  items: ReviewView[];
  meta: PaginationMeta;
}

/** What the current visitor may do on the PDP. */
export interface ReviewViewerState {
  canReview: boolean;
  reviewed: boolean;
  existingStatus: ReviewStatus | null;
}

/** Maps the public sort keys to a deterministic MongoDB sort. */
export function reviewSortDocument(sort: ReviewSort): Record<string, 1 | -1> {
  switch (sort) {
    case "highest":
      return { rating: -1, createdAt: -1, _id: -1 };
    case "lowest":
      return { rating: 1, createdAt: -1, _id: -1 };
    case "newest":
    default:
      return { createdAt: -1, _id: -1 };
  }
}

/** The delivered order that qualified the reviewer (stored for audit). */
async function findDeliveredOrder(userId: string, productId: string) {
  return Order.findOne({
    user: userId,
    status: "delivered",
    items: { $elemMatch: { product: new Types.ObjectId(productId) } },
  })
    .select("_id")
    .lean();
}

/** True when the user has received the product (a delivered order line). */
async function hasReceivedProduct(userId: string, productId: string): Promise<boolean> {
  return (await findDeliveredOrder(userId, productId)) !== null;
}

async function reviewerName(userId: string): Promise<string> {
  const user = await User.findById(userId).select("name").lean();
  return user?.name ?? "Customer";
}

function toReviewView(
  doc: {
    _id: Types.ObjectId;
    rating: number;
    title?: string;
    body: string;
    status: ReviewStatus;
    createdAt: Date;
  },
  name: string,
): ReviewView {
  return {
    id: doc._id.toString(),
    rating: doc.rating,
    ...(doc.title ? { title: doc.title } : {}),
    body: doc.body,
    status: doc.status,
    createdAt: doc.createdAt,
    reviewer: { name },
  };
}

/**
 * Writes one review for a delivered purchase.
 *
 * Order of checks matters: 404 (product gone) → 403 (never received it)
 * → 409 (already reviewed), so a stranger learns nothing about which
 * products exist beyond the public catalogue.
 */
export async function createReview(
  userId: string,
  productId: string,
  input: CreateReviewInput,
): Promise<ReviewView> {
  await connectDB();

  const product = await Product.findById(productId).select("_id name").lean();
  if (!product) throw new NotFoundError("Product");

  const deliveredOrder = await findDeliveredOrder(userId, productId);
  if (!deliveredOrder) {
    throw new ForbiddenError("You can only review products you have received");
  }

  const existing = await Review.exists({ user: userId, product: productId });
  if (existing) throw new ConflictError("You have already reviewed this product");

  try {
    const doc = await Review.create({
      user: userId,
      product: productId,
      order: deliveredOrder._id,
      rating: input.rating,
      title: input.title,
      body: input.body,
      status: "pending",
    });

    await notifyStaff({
      type: "review_pending",
      title: `New ${input.rating}-star review for ${product.name}`,
      body: input.title || `“${input.body.slice(0, 120)}”`,
      link: "/dashboard/reviews",
      metadata: {
        reviewId: doc._id.toString(),
        productId,
        rating: input.rating,
      },
    });

    return toReviewView(doc, await reviewerName(userId));
  } catch (error) {
    // Lost a concurrent duplicate race — still a duplicate to the client.
    if (isDuplicateKeyError(error)) {
      throw new ConflictError("You have already reviewed this product");
    }
    throw error;
  }
}

/**
 * Public list: `approved` reviews of one product, hydrated with the
 * reviewer's display name (never the email).
 */
export async function listProductReviews(
  productId: string,
  query: ListReviewsQuery,
): Promise<ReviewListResult> {
  await connectDB();

  const filter = { product: productId, status: "approved" as const };
  const skip = (query.page - 1) * query.limit;

  const [rows, total] = await Promise.all([
    Review.find(filter)
      .sort(reviewSortDocument(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean(),
    Review.countDocuments(filter),
  ]);

  const userIds = [...new Set(rows.map((row) => row.user.toString()))];
  const users =
    userIds.length > 0
      ? await User.find({ _id: { $in: userIds } }).select("name").lean()
      : [];
  const nameById = new Map(users.map((user) => [user._id.toString(), user.name]));

  return {
    items: rows.map((row) =>
      toReviewView(row, nameById.get(row.user.toString()) ?? "Customer"),
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/**
 * What the signed-in visitor may do on the PDP. Guests are never asked
 * to authenticate implicitly — the page renders the sign-in prompt.
 */
export async function getReviewViewerState(
  userId: string | null,
  productId: string,
): Promise<ReviewViewerState> {
  if (!userId) return { canReview: false, reviewed: false, existingStatus: null };

  await connectDB();

  const existing = await Review.findOne({ user: userId, product: productId })
    .select("status")
    .lean();
  if (existing) {
    return { canReview: false, reviewed: true, existingStatus: existing.status };
  }

  const received = await hasReceivedProduct(userId, productId);
  return { canReview: received, reviewed: false, existingStatus: null };
}

/**
 * Rebuilds `Product.rating` from the approved reviews — the single
 * writer of the denormalised rollup. Called after every moderation
 * change (approve / reject / delete) so the storefront, the `minRating`
 * filter and the JSON-LD `aggregateRating` all read the same numbers.
 */
export async function recomputeProductRating(productId: string): Promise<void> {
  await connectDB();

  const [rollup] = await Review.aggregate<{ average: number; count: number }>([
    { $match: { product: new Types.ObjectId(productId), status: "approved" } },
    { $group: { _id: "$product", average: { $avg: "$rating" }, count: { $sum: 1 } } },
  ]);

  const average = rollup ? Math.round(rollup.average * 10) / 10 : 0;
  const count = rollup?.count ?? 0;

  await Product.updateOne(
    { _id: new Types.ObjectId(productId) },
    { $set: { "rating.average": average, "rating.count": count } },
  );
}

import type { QueryFilter } from "mongoose";
import { Types } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { computeDiscount } from "@/lib/orders/pricing";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { Coupon, type CouponSchemaType } from "@/models/Coupon";
import { Order } from "@/models/Order";
import type {
  CreateCouponInput,
  ListCouponsQuery,
  UpdateCouponInput,
} from "@/lib/validations/coupon.schema";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";

/**
 * Coupon service (Phase 11).
 *
 * Split in two halves:
 *
 * - **Admin write side** — CRUD behind `coupons:*` permissions, every
 *   mutation appended to `activity_logs` (§14: "coupon created").
 * - **Redemption** — `validateCouponForOrder()` enforces every rule
 *   (window, minimum, global and per-customer limits) against the live
 *   document at placement time; `reserveCoupon()` then claims a slot
 *   with a *conditional* `$inc` so the last redemption is race-safe,
 *   and `releaseCoupon()` puts the slot back when placement fails
 *   (compensation, matching the stock rollback in `placeOrder`).
 *
 * Per-customer usage is derived from `Order.coupon.code` — the order
 * snapshot is the ledger, so it can never drift. Re-using a deleted
 * code therefore inherits its history (the safe direction: a returning
 * customer cannot double-dip).
 */

/** Lifecycle shown in the dashboard status column and filter. */
export type CouponStatus = "active" | "scheduled" | "expired" | "inactive" | "exhausted";

export interface AdminCouponDTO {
  id: string;
  code: string;
  description?: string;
  discountType: "fixed" | "percentage";
  discountValue: number;
  minOrderAmount: number;
  maxDiscount?: number;
  usageLimit?: number;
  usedCount: number;
  perCustomerLimit: number;
  startsAt?: Date;
  expiresAt?: Date;
  isActive: boolean;
  status: CouponStatus;
  createdAt: Date;
  updatedAt: Date;
}

/** Effective status: the toggle wins, then the window, then the quota. */
function statusOf(doc: {
  isActive: boolean;
  startsAt?: Date | null;
  expiresAt?: Date | null;
  usageLimit?: number | null;
  usedCount: number;
}, now = new Date()): CouponStatus {
  if (!doc.isActive) return "inactive";
  if (doc.expiresAt && doc.expiresAt <= now) return "expired";
  if (doc.startsAt && doc.startsAt > now) return "scheduled";
  if (doc.usageLimit != null && doc.usedCount >= doc.usageLimit) return "exhausted";
  return "active";
}

function toAdminDTO(doc: CouponSchemaType): AdminCouponDTO {
  return {
    id: doc._id.toString(),
    code: doc.code,
    description: doc.description ?? undefined,
    discountType: doc.discountType,
    discountValue: doc.discountValue,
    minOrderAmount: doc.minOrderAmount,
    maxDiscount: doc.maxDiscount ?? undefined,
    usageLimit: doc.usageLimit ?? undefined,
    usedCount: doc.usedCount,
    perCustomerLimit: doc.perCustomerLimit,
    startsAt: doc.startsAt ?? undefined,
    expiresAt: doc.expiresAt ?? undefined,
    isActive: doc.isActive,
    status: statusOf(doc),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* ------------------------------------------------------------------ */
/* Admin reads                                                         */
/* ------------------------------------------------------------------ */

/** All coupons (incl. disabled) for the dashboard table. */
export async function listCouponsAdmin(
  query: ListCouponsQuery,
): Promise<{ items: AdminCouponDTO[]; meta: PaginationMeta }> {
  await connectDB();

  const now = new Date();
  const filter: QueryFilter<CouponSchemaType> = {};

  if (query.q) {
    const pattern = escapeRegex(query.q);
    filter.$or = [
      { code: { $regex: pattern, $options: "i" } },
      { description: { $regex: pattern, $options: "i" } },
    ];
  }

  if (query.status === "active") {
    filter.$and = [
      { isActive: true },
      { $or: [{ expiresAt: null }, { expiresAt: { $gte: now } }] },
      { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      // Not exhausted: usedCount below the limit (absent limit = open).
      {
        $expr: {
          $lt: ["$usedCount", { $ifNull: ["$usageLimit", Number.MAX_SAFE_INTEGER] }],
        },
      },
    ];
  } else if (query.status === "inactive") {
    filter.isActive = false;
  } else if (query.status === "expired") {
    filter.expiresAt = { $lte: now };
  }

  const [docs, total] = await Promise.all([
    Coupon.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Coupon.countDocuments(filter),
  ]);

  return {
    items: docs.map((doc) => toAdminDTO(doc as unknown as CouponSchemaType)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/** Single coupon by id (any status), or `null`. */
export async function getCouponAdmin(id: string): Promise<AdminCouponDTO | null> {
  await connectDB();

  const doc = await Coupon.findById(id).lean();
  return doc ? toAdminDTO(doc as unknown as CouponSchemaType) : null;
}

/* ------------------------------------------------------------------ */
/* Admin writes                                                        */
/* ------------------------------------------------------------------ */

/** Creates a coupon and logs it (`module: "coupons"`). */
export async function createCoupon(
  input: CreateCouponInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<AdminCouponDTO> {
  await connectDB();

  let doc: CouponSchemaType;
  try {
    doc = await Coupon.create({
      code: input.code,
      description: input.description,
      discountType: input.discountType,
      discountValue: input.discountValue,
      minOrderAmount: input.minOrderAmount,
      maxDiscount: input.maxDiscount,
      usageLimit: input.usageLimit,
      perCustomerLimit: input.perCustomerLimit,
      startsAt: input.startsAt,
      expiresAt: input.expiresAt,
      isActive: input.isActive,
      usedCount: 0,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(`Coupon code "${input.code}" already exists`);
    }
    throw error;
  }

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "created",
    module: "coupons",
    targetId: doc._id.toString(),
    targetModel: "Coupon",
    description: `Created coupon ${doc.code} (${describeDiscount(doc)})`,
    metadata: {
      code: doc.code,
      discountType: doc.discountType,
      discountValue: doc.discountValue,
    },
    ...meta,
  });

  return toAdminDTO(doc);
}

/** Updates a coupon (never touches `usedCount`) and logs the change. */
export async function updateCoupon(
  id: string,
  input: UpdateCouponInput,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<AdminCouponDTO> {
  await connectDB();

  const existing = await Coupon.findById(id);
  if (!existing) throw new NotFoundError("Coupon not found");

  const changes: Record<string, unknown> = {};
  // `Record<string, unknown>` on purpose: mongoose *strips* `undefined`
  // from `$set`, so clearing a nullable field must send `null`.
  const set: Record<string, unknown> = {};

  const assign = <K extends keyof CouponSchemaType>(key: K, value: CouponSchemaType[K]) => {
    if (existing[key] !== value) {
      changes[key] = { from: existing[key] ?? null, to: value ?? null };
      set[key] = value;
    }
  };

  if (input.code !== undefined) assign("code", input.code);
  if (input.description !== undefined) assign("description", input.description);
  if (input.discountType !== undefined) assign("discountType", input.discountType);
  if (input.discountValue !== undefined) assign("discountValue", input.discountValue);
  if (input.minOrderAmount !== undefined) assign("minOrderAmount", input.minOrderAmount);
  if (input.perCustomerLimit !== undefined) assign("perCustomerLimit", input.perCustomerLimit);
  if (input.isActive !== undefined) assign("isActive", input.isActive);
  // Nullable clears: `null` removes the stored value (mongoose drops
  // `undefined` from `$set`, so the null must survive to the driver).
  if (input.maxDiscount !== undefined) {
    const value = input.maxDiscount ?? null;
    if ((existing.maxDiscount ?? null) !== value) {
      changes.maxDiscount = { from: existing.maxDiscount ?? null, to: value };
      set.maxDiscount = value;
    }
  }
  if (input.usageLimit !== undefined) {
    const value = input.usageLimit ?? null;
    if ((existing.usageLimit ?? null) !== value) {
      changes.usageLimit = { from: existing.usageLimit ?? null, to: value };
      set.usageLimit = value;
    }
  }
  if (input.startsAt !== undefined) {
    const value = input.startsAt ?? null;
    if ((existing.startsAt?.getTime() ?? null) !== (value instanceof Date ? value.getTime() : value)) {
      changes.startsAt = { from: existing.startsAt ?? null, to: value };
      set.startsAt = value;
    }
  }
  if (input.expiresAt !== undefined) {
    const value = input.expiresAt ?? null;
    if ((existing.expiresAt?.getTime() ?? null) !== (value instanceof Date ? value.getTime() : value)) {
      changes.expiresAt = { from: existing.expiresAt ?? null, to: value };
      set.expiresAt = value;
    }
  }

  if (Object.keys(changes).length === 0) return toAdminDTO(existing.toObject() as CouponSchemaType);

  // A code change can race another create — E11000 translates to 409.
  try {
    await existing.updateOne({ $set: set });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new ConflictError(`Coupon code "${input.code}" already exists`);
    }
    throw error;
  }

  const updated = await Coupon.findById(id).lean();

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "updated",
    module: "coupons",
    targetId: id,
    targetModel: "Coupon",
    description: `Updated coupon ${existing.code} (${Object.keys(changes).join(", ")})`,
    metadata: { code: existing.code, changes },
    ...meta,
  });

  return toAdminDTO(updated as unknown as CouponSchemaType);
}

/**
 * Hard-deletes a coupon.
 *
 * Safe with order history: orders store their own snapshot of the code
 * and discount amount, so a deleted coupon never rewrites a bill.
 */
export async function deleteCoupon(
  id: string,
  actor: AuthContext,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<{ id: string; code: string }> {
  await connectDB();

  const doc = await Coupon.findByIdAndDelete(id);
  if (!doc) throw new NotFoundError("Coupon not found");

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "deleted",
    module: "coupons",
    targetId: id,
    targetModel: "Coupon",
    description: `Deleted coupon ${doc.code}`,
    metadata: { code: doc.code, usedCount: doc.usedCount },
    ...meta,
  });

  return { id: doc._id.toString(), code: doc.code };
}

/* ------------------------------------------------------------------ */
/* Redemption                                                          */
/* ------------------------------------------------------------------ */

export interface CouponApplication {
  coupon: {
    id: string;
    code: string;
    discountType: "fixed" | "percentage";
    discountValue: number;
    maxDiscount?: number;
  };
  discountAmount: number;
}

function describeDiscount(doc: {
  discountType: string;
  discountValue: number;
}): string {
  return doc.discountType === "percentage"
    ? `${doc.discountValue}% off`
    : `৳${doc.discountValue} off`;
}

/**
 * Validates a coupon against a would-be order and returns the discount.
 *
 * Every rule runs here, server-side, against the *live* document at
 * placement time — a coupon disabled or expired after the customer
 * typed it still fails. The amount is computed by `computeDiscount()`,
 * the same pure function the preview uses.
 *
 * @param code as typed by the customer (normalised to uppercase).
 * @param userId the signed-in customer (per-customer limit).
 * @param subtotal pre-discount subtotal of the billable lines.
 * @throws BadRequestError with a customer-facing reason.
 */
export async function validateCouponForOrder(
  code: string,
  userId: string,
  subtotal: number,
): Promise<CouponApplication> {
  await connectDB();

  const coupon = await Coupon.findOne({ code: code.trim().toUpperCase() }).lean();
  if (!coupon) throw new BadRequestError("Invalid coupon code");

  if (!coupon.isActive) throw new BadRequestError("This coupon is no longer active");

  const now = new Date();
  if (coupon.startsAt && now < coupon.startsAt) {
    throw new BadRequestError("This coupon is not active yet");
  }
  if (coupon.expiresAt && now > coupon.expiresAt) {
    throw new BadRequestError("This coupon has expired");
  }
  if (subtotal < coupon.minOrderAmount) {
    throw new BadRequestError(
      `This coupon requires a minimum order of ৳${coupon.minOrderAmount}`,
    );
  }
  if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) {
    throw new BadRequestError("This coupon has been fully redeemed");
  }

  const redeemed = await Order.countDocuments({
    user: new Types.ObjectId(userId),
    "coupon.code": coupon.code,
  });
  if (redeemed >= coupon.perCustomerLimit) {
    throw new BadRequestError("You have already used this coupon");
  }

  const discountAmount = computeDiscount(subtotal, coupon);
  if (discountAmount <= 0) {
    throw new BadRequestError("This coupon does not apply to your order");
  }

  return {
    coupon: {
      id: coupon._id.toString(),
      code: coupon.code,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      maxDiscount: coupon.maxDiscount ?? undefined,
    },
    discountAmount,
  };
}

/**
 * Claims one redemption slot with a conditional `$inc`.
 *
 * The query re-checks the window and the quota atomically, so two
 * concurrent checkouts can never both take the last slot.
 *
 * @throws ConflictError when the coupon is no longer redeemable.
 */
export async function reserveCoupon(couponId: Types.ObjectId | string): Promise<void> {
  await connectDB();

  const now = new Date();
  const result = await Coupon.updateOne(
    {
      _id: couponId,
      isActive: true,
      $or: [{ startsAt: null }, { startsAt: { $lte: now } }],
      $and: [{ $or: [{ expiresAt: null }, { expiresAt: { $gte: now } }] }],
      $expr: {
        $lt: ["$usedCount", { $ifNull: ["$usageLimit", Number.MAX_SAFE_INTEGER] }],
      },
    },
    { $inc: { usedCount: 1 } },
  );

  if (result.modifiedCount === 0) {
    throw new ConflictError("This coupon is no longer available");
  }
}

/** Puts a claimed slot back when order placement fails (compensation). */
export async function releaseCoupon(couponId: Types.ObjectId | string): Promise<void> {
  await Coupon.updateOne(
    { _id: couponId, usedCount: { $gte: 1 } },
    { $inc: { usedCount: -1 } },
  ).catch(() => undefined);
}

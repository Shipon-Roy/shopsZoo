import { Types } from "mongoose";

import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import type { ListInventoryQuery } from "@/lib/validations/inventory.schema";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import {
  InventoryMovement,
  type InventoryMovementType,
} from "@/models/InventoryMovement";
import { Product } from "@/models/Product";
import type { AuthContext } from "@/lib/auth/guards";
import type { PaginationMeta } from "@/types/api";

import { recordActivity } from "./activity-log.service";

/**
 * Inventory movements ledger (Phase 14 — §8).
 *
 * One append-only row per change of a sellable stock pool. The rows are
 * written *alongside* the stock mutations (never instead of them): the
 * live `Product.stock` stays the source of truth, the ledger is the
 * explainable history behind it. Writes here are best-effort inside
 * committed order flows (`recordMovementSafe`) so an audit row can
 * never fail an order that already exists — a manual adjustment, by
 * contrast, reports the failure honestly.
 *
 * `stockAfter` is read from the live document at record time, so two
 * concurrent mutations may interleave the reads; the delta (the actual
 * event) is always exact.
 */

export interface InventoryMovementView {
  id: string;
  product: { id: string; name: string };
  variantId?: string;
  variantLabel?: string;
  type: InventoryMovementType;
  delta: number;
  stockAfter: number;
  reason?: string;
  orderNumber?: string;
  actor?: { name: string };
  createdAt: Date;
}

export interface RecordMovementInput {
  product: string;
  variantId?: string;
  variantLabel?: string;
  type: InventoryMovementType;
  /** Signed: negative = stock left the pool. */
  delta: number;
  /** Pool value after the change; read from the live doc when omitted. */
  stockAfter?: number;
  reason?: string;
  order?: string;
  orderNumber?: string;
  actor?: { id: string; name: string };
}

interface LeanMovement {
  _id: { toString(): string };
  product: { toString(): string };
  variantId?: { toString(): string };
  variantLabel?: string;
  type: InventoryMovementType;
  delta: number;
  stockAfter: number;
  reason?: string;
  orderNumber?: string;
  actor?: { name: string };
  createdAt: Date;
}

function toView(
  doc: LeanMovement,
  productName: string,
): InventoryMovementView {
  return {
    id: doc._id.toString(),
    product: { id: doc.product.toString(), name: productName },
    ...(doc.variantId ? { variantId: doc.variantId.toString() } : {}),
    ...(doc.variantLabel ? { variantLabel: doc.variantLabel } : {}),
    type: doc.type,
    delta: doc.delta,
    stockAfter: doc.stockAfter,
    ...(doc.reason ? { reason: doc.reason } : {}),
    ...(doc.orderNumber ? { orderNumber: doc.orderNumber } : {}),
    ...(doc.actor ? { actor: { name: doc.actor.name } } : {}),
    createdAt: doc.createdAt,
  };
}

/** Current value of one pool: the option's own stock, or the rollup. */
async function readPool(
  productId: string,
  variantId?: string,
): Promise<number | null> {
  const doc = await Product.findById(productId).select("stock variants").lean();
  if (!doc) return null;
  if (!variantId) return doc.stock;
  const option = (doc.variants ?? []).find(
    (variant) => variant._id.toString() === variantId,
  );
  // An option that vanished has no pool left to report.
  return option ? option.stock : 0;
}

/** Appends one row. Throws on failure — callers decide what that means. */
export async function recordMovement(input: RecordMovementInput): Promise<void> {
  await connectDB();

  let stockAfter = input.stockAfter;
  if (stockAfter === undefined) {
    const pool = await readPool(input.product, input.variantId);
    // The product disappeared concurrently — there is nothing to
    // reconcile, and inventing a number would poison the ledger.
    if (pool === null) return;
    stockAfter = pool;
  }

  await InventoryMovement.create({
    product: new Types.ObjectId(input.product),
    ...(input.variantId ? { variantId: new Types.ObjectId(input.variantId) } : {}),
    ...(input.variantLabel ? { variantLabel: input.variantLabel } : {}),
    type: input.type,
    delta: input.delta,
    stockAfter,
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.order ? { order: new Types.ObjectId(input.order) } : {}),
    ...(input.orderNumber ? { orderNumber: input.orderNumber } : {}),
    ...(input.actor
      ? { actor: { id: new Types.ObjectId(input.actor.id), name: input.actor.name } }
      : {}),
  });
}

/**
 * Best-effort variant for committed business operations (an order was
 * placed, stock was restored): a failed audit row is logged, never
 * propagated — restocking or failing an already-created order to fix
 * the ledger would be strictly worse than a gap the reconciliation
 * view can explain.
 */
export async function recordMovementSafe(input: RecordMovementInput): Promise<void> {
  try {
    await recordMovement(input);
  } catch (error) {
    console.error(
      "[inventory] failed to record movement:",
      error instanceof Error ? error.message : error,
    );
  }
}

export interface ListMovementsResult {
  items: InventoryMovementView[];
  meta: PaginationMeta;
}

/** Paged movement list, newest first, with product names hydrated. */
export async function listMovements(
  query: ListInventoryQuery,
): Promise<ListMovementsResult> {
  await connectDB();

  const filter: Record<string, unknown> = {};
  if (query.product) filter.product = query.product;
  if (query.type) filter.type = query.type;
  if (query.from || query.to) {
    const range: { $gte?: Date; $lt?: Date } = {};
    if (query.from) range.$gte = new Date(`${query.from}T00:00:00.000Z`);
    if (query.to) {
      // Inclusive end day: [to 00:00, to+1day 00:00).
      const end = new Date(`${query.to}T00:00:00.000Z`);
      range.$lt = new Date(end.getTime() + 24 * 60 * 60 * 1000);
    }
    filter.createdAt = range;
  }

  const skip = (query.page - 1) * query.limit;
  const [rows, total] = await Promise.all([
    InventoryMovement.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean(),
    InventoryMovement.countDocuments(filter),
  ]);

  const productIds = [...new Set(rows.map((row) => row.product.toString()))];
  const products =
    productIds.length > 0
      ? await Product.find({ _id: { $in: productIds } }).select("name").lean()
      : [];
  const nameById = new Map(
    products.map((product) => [product._id.toString(), product.name]),
  );

  return {
    items: rows.map((row) =>
      toView(row, nameById.get(row.product.toString()) ?? "Deleted product"),
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export interface AdjustStockResult {
  movement: InventoryMovementView;
  /** The product's rollup after the change (what the form shows). */
  stock: number;
}

/**
 * Manual stock correction from the dashboard (type `adjustment`).
 *
 * The guard and the change happen in **one** document update, so a
 * concurrent write cannot squeeze a pool below zero between the check
 * and the write (the same single-document atomicity `placeOrder`
 * relies on):
 *
 *  - single-SKU pool → `$expr` re-checks `stock + delta >= 0`, then `$inc`;
 *  - option pool → one `$expr` checks *both* the rollup and the exact
 *    option (via `$filter`), then an aggregation pipeline raises only
 *    that option's stock and the rollup together.
 *
 * @throws NotFoundError (product / option gone), ConflictError (would
 *         go below zero — including a lost race).
 */
export async function adjustStock(
  input: { product: string; variant?: string; delta: number; reason: string },
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<AdjustStockResult> {
  await connectDB();

  const product = await Product.findById(input.product).lean();
  if (!product) throw new NotFoundError("Product");

  let variantLabel: string | undefined;
  if (input.variant) {
    const option = (product.variants ?? []).find(
      (variant) => variant._id.toString() === input.variant,
    );
    if (!option) {
      throw new BadRequestError("That option does not exist on this product");
    }
    variantLabel = option.label;
  }

  const delta = input.delta;
  const optionId = input.variant ? new Types.ObjectId(input.variant) : null;

  let updated;
  if (optionId) {
    // One $expr guards both pools; the pipeline then changes exactly
    // the option the guard approved (and the rollup with it).
    updated = await Product.findOneAndUpdate(
      {
        _id: product._id,
        $expr: {
          $and: [
            { $gte: [{ $add: ["$stock", delta] }, 0] },
            {
              $gt: [
                {
                  $size: {
                    $filter: {
                      input: { $ifNull: ["$variants", []] },
                      as: "v",
                      cond: {
                        $and: [
                          { $eq: ["$$v._id", optionId] },
                          { $gte: [{ $add: ["$$v.stock", delta] }, 0] },
                        ],
                      },
                    },
                  },
                },
                0,
              ],
            },
          ],
        },
      },
      [
        {
          $set: {
            stock: { $add: ["$stock", delta] },
            variants: {
              $map: {
                input: { $ifNull: ["$variants", []] },
                as: "v",
                in: {
                  $cond: [
                    { $eq: ["$$v._id", optionId] },
                    {
                      $mergeObjects: [
                        "$$v",
                        { stock: { $add: ["$$v.stock", delta] } },
                      ],
                    },
                    "$$v",
                  ],
                },
              },
            },
          },
        },
      ],
      // Mongoose 9 refuses an array update unless the caller opts into
      // aggregation-pipeline updates (the driver accepts them natively).
      { returnDocument: "after", updatePipeline: true },
    );
  } else {
    updated = await Product.findOneAndUpdate(
      { _id: product._id, $expr: { $gte: [{ $add: ["$stock", delta] }, 0] } },
      { $inc: { stock: delta } },
      { returnDocument: "after" },
    );
  }

  if (!updated) {
    throw new ConflictError(
      "That adjustment would take the stock below zero — check the current value and try again",
    );
  }

  const stockAfter = optionId
    ? (updated.variants ?? []).find(
        (variant) => variant._id.toString() === optionId.toString(),
      )?.stock ?? 0
    : updated.stock;

  const doc = await InventoryMovement.create({
    product: product._id,
    ...(optionId ? { variantId: optionId } : {}),
    ...(variantLabel ? { variantLabel } : {}),
    type: "adjustment",
    delta,
    stockAfter,
    reason: input.reason,
    actor: { id: new Types.ObjectId(actor.id), name: actor.name },
  });

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "stock_adjusted",
    module: "products",
    targetId: product._id.toString(),
    targetModel: "Product",
    description: `Adjusted stock of ${product.name}${
      variantLabel ? ` (${variantLabel})` : ""
    } by ${delta > 0 ? `+${delta}` : delta} → ${stockAfter} (${input.reason})`,
    metadata: {
      delta,
      stockAfter,
      reason: input.reason,
      ...(optionId ? { variantLabel } : {}),
    },
    ...requestMeta,
  });

  return {
    movement: toView(doc.toObject() as LeanMovement, product.name),
    stock: updated.stock,
  };
}

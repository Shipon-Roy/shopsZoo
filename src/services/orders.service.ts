import { Types } from "mongoose";

import { ORDERS_PAUSED_MESSAGE, type OrderStatus } from "@/config/constants";
import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { formatOrderNumber } from "@/lib/orders/number";
import { applyCoupon, computeTotals } from "@/lib/orders/pricing";
import { isCustomerCancellable } from "@/lib/orders/status";
import { buildPaginationMeta } from "@/lib/utils/pagination";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { Cart } from "@/models/Cart";
import { Counter } from "@/models/Counter";
import {
  Order,
  type OrderCouponSnapshot,
  type OrderItemSnapshot,
  type ShippingAddress,
} from "@/models/Order";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import type { PaginationMeta } from "@/types/api";
import type {
  CreateOrderInput,
  ListMyOrdersQuery,
} from "@/lib/validations/order.schema";

import { recordActivity } from "./activity-log.service";
import { getStoreSettings, toShippingRule } from "./settings.service";
import {
  releaseCoupon,
  reserveCoupon,
  validateCouponForOrder,
  type CouponApplication,
} from "./coupons.service";
import { notifyStaff, notifyUser } from "./notifications.service";
import {
  recordMovementSafe,
} from "./inventory.service";
import { toImageDTO, type ProductImageDTO } from "./products.service";
import { getShipmentByOrder, type ShipmentView } from "./shipments.service";

/** Stock at or below this after an order triggers a low-stock alert. */
const LOW_STOCK_THRESHOLD = 5;

/**
 * Customer order service (Phase 5 — cash on delivery).
 *
 * Placement is the money path, so every rule lives here, server-side:
 *
 * 1. only the signed-in user's cart is read;
 * 2. prices and totals come from the live catalogue via `computeTotals()`
 *    — the request body carries an address, never numbers;
 * 3. stock is decremented atomically per line (`stock: { $gte: qty }`
 *    guard) with a compensating rollback if any line fails, so two
 *    concurrent checkouts can never oversell;
 * 4. line items are snapshots (name/price/sku copied at placement), so
 *    later catalogue edits never rewrite an order;
 * 5. the cart is cleared only after the order document exists.
 *
 * No multi-document transactions are used (the deployment may be a
 * standalone MongoDB); consistency is restored by explicit compensation
 * instead — see the rollback paths below.
 */

export interface OrderItemView {
  product: string;
  name: string;
  slug: string;
  sku?: string;
  price: number;
  compareAtPrice?: number;
  qty: number;
  image: ProductImageDTO | null;
  /** Variant chosen at placement ("Large / Red"), when there was one. */
  variantLabel?: string;
}

export interface OrderStatusEntryView {
  status: string;
  at: Date;
  byName?: string;
  note?: string;
}

export interface OrderSummaryView {
  id: string;
  orderNumber: string;
  status: string;
  paymentMethod: string;
  total: number;
  itemCount: number;
  placedAt: Date;
}

export interface OrderDetailView extends OrderSummaryView {
  subtotal: number;
  /** Coupon discount taken off the subtotal (0 without a coupon). */
  discount: number;
  /** Redeemed coupon snapshot — survives coupon edits/deletion. */
  coupon?: OrderCouponSnapshot;
  shippingFee: number;
  items: OrderItemView[];
  shippingAddress: ShippingAddress;
  note?: string;
  statusHistory: OrderStatusEntryView[];
  /** Courier shipment booked for this order, or `null` (Phase 7). */
  shipment: ShipmentView | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderListResult {
  items: OrderSummaryView[];
  meta: PaginationMeta;
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

/** Resolves snapshot image ids against the image collection (best-effort). */
async function hydrateItems(items: OrderItemSnapshot[]): Promise<OrderItemView[]> {
  const imageIds = items
    .map((item) => item.imageId)
    .filter((id): id is Types.ObjectId => Boolean(id));

  const images =
    imageIds.length > 0
      ? await ProductImage.find({ _id: { $in: imageIds } }).lean()
      : [];

  const byId = new Map(images.map((image) => [image._id.toString(), toImageDTO(image)]));

  return items.map((item) => ({
    product: item.product.toString(),
    name: item.name,
    slug: item.slug,
    sku: item.sku,
    price: item.price,
    compareAtPrice: item.compareAtPrice,
    qty: item.qty,
    image: item.imageId ? byId.get(item.imageId.toString()) ?? null : null,
    ...(item.variantLabel ? { variantLabel: item.variantLabel } : {}),
  }));
}

/** Maps an order doc to its list-row DTO (shared with the admin list). */
export function toSummary(doc: {
  _id: { toString(): string };
  orderNumber: string;
  status: string;
  paymentMethod: string;
  total: number;
  items: readonly unknown[];
  placedAt: Date;
}): OrderSummaryView {
  return {
    id: doc._id.toString(),
    orderNumber: doc.orderNumber,
    status: doc.status,
    paymentMethod: doc.paymentMethod,
    total: doc.total,
    itemCount: doc.items.length,
    placedAt: doc.placedAt,
  };
}

/** Full detail DTO with hydrated snapshot images (admin + customer). */
export async function toDetail(
  doc: {
    _id: { toString(): string };
    orderNumber: string;
    status: string;
    paymentMethod: string;
    subtotal: number;
    /** Older documents predate coupons and may not carry the field. */
    discount?: number;
    coupon?: OrderCouponSnapshot;
    shippingFee: number;
    total: number;
    items: OrderItemSnapshot[];
    shippingAddress: ShippingAddress;
    note?: string;
    statusHistory: { status: string; at: Date; byName?: string; note?: string }[];
    placedAt: Date;
    createdAt: Date;
    updatedAt: Date;
  },
): Promise<OrderDetailView> {
  return {
    ...toSummary(doc),
    subtotal: doc.subtotal,
    discount: doc.discount ?? 0,
    coupon: doc.coupon ?? undefined,
    shippingFee: doc.shippingFee,
    items: await hydrateItems(doc.items),
    shippingAddress: doc.shippingAddress,
    note: doc.note,
    statusHistory: doc.statusHistory.map((entry) => ({
      status: entry.status,
      at: entry.at,
      byName: entry.byName,
      note: entry.note,
    })),
    shipment: await getShipmentByOrder(doc._id.toString()),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Order numbers                                                        */
/* ------------------------------------------------------------------ */

/** Allocates the next `SZ-000123` id with a race-free `$inc`. */
async function nextOrderNumber(prefix: string): Promise<string> {
  const counter = await Counter.findOneAndUpdate(
    { _id: "order" },
    { $inc: { seq: 1 } },
    { returnDocument: "after", upsert: true },
  );

  const seq = counter?.seq ?? 1;
  return formatOrderNumber(prefix, seq);
}

/* ------------------------------------------------------------------ */
/* Placement                                                            */
/* ------------------------------------------------------------------ */

interface StockReservation {
  id: Types.ObjectId;
  qty: number;
  /** Set when the line sold a variant option (Phase 13). */
  variantId?: Types.ObjectId;
}

/**
 * Puts back stock/soldCount for lines already decremented.
 *
 * A variant line restores *both* pools in one atomic update: the
 * option's own `variants.$.stock` and the product rollup that every
 * listing query reads. If the option vanished while the order was in
 * flight (an admin deleted it), the product-level rollback still runs so
 * the rollup cannot be left short.
 */
async function releaseStock(reservations: StockReservation[]): Promise<void> {
  for (const { id, qty, variantId } of reservations) {
    if (variantId) {
      const restored = await Product.updateOne(
        { _id: id, "variants._id": variantId },
        { $inc: { stock: qty, soldCount: -qty, "variants.$.stock": qty } },
      ).catch(() => null);

      if (restored && restored.matchedCount === 0) {
        await Product.updateOne(
          { _id: id },
          { $inc: { stock: qty, soldCount: -qty } },
        ).catch(() => undefined);
      }
    } else {
      await Product.updateOne(
        { _id: id },
        { $inc: { stock: qty, soldCount: -qty } },
      ).catch(() => undefined);
    }
    // soldCount must never go negative (e.g. after an odd history).
    await Product.updateOne(
      { _id: id, soldCount: { $lt: 0 } },
      { $set: { soldCount: 0 } },
    ).catch(() => undefined);
  }
}

/**
 * Places an order from the user's cart.
 *
 * @param actor the signed-in customer (from `requireAuth()`).
 * @throws BadRequestError when the cart is empty or nothing is purchasable.
 * @throws ConflictError when stock cannot cover a line.
 */
export async function placeOrder(
  actor: AuthContext,
  input: CreateOrderInput,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<OrderDetailView> {
  await connectDB();

  // Idempotency (Phase 14, §18): a retry of the same checkout attempt
  // resolves to the order the first attempt already created. This runs
  // before any cart work on purpose — the first attempt emptied the
  // cart, so a replay must never depend on it.
  if (input.idempotencyKey) {
    const replayed = await Order.findOne({
      user: actor.id,
      idempotencyKey: input.idempotencyKey,
    }).lean();
    if (replayed) return toDetail(replayed);
  }

  // Store-wide ordering switch (Settings → Checkout & orders). Checked
  // after the idempotency replay so a retry of an order placed before the
  // pause still resolves to that existing order.
  const settings = await getStoreSettings();
  if (settings.ordersPaused) {
    throw new BadRequestError(
      settings.ordersPausedMessage || ORDERS_PAUSED_MESSAGE,
    );
  }

  const cart = await Cart.findOne({ ownerKind: "user", ownerKey: actor.id }).lean();
  if (!cart || cart.items.length === 0) {
    throw new BadRequestError("Your cart is empty");
  }

  const productIds = cart.items.map((item) => item.product.toString());
  const products = await Product.find({ _id: { $in: productIds } })
    .select("name slug sku price compareAtPrice stock status variants")
    .lean();
  const byId = new Map(products.map((doc) => [doc._id.toString(), doc]));

  // Build the billable lines: published products only, stock-checked.
  // A line that names a variant must still find it, active, on the
  // product — an option the dashboard removed or paused is skipped
  // exactly like an unpublished product, and the cart keeps showing it
  // as unavailable until the customer drops it.
  const lines: {
    item: (typeof cart.items)[number];
    product: (typeof products)[number];
    variant?: (typeof products)[number]["variants"][number];
  }[] = [];
  for (const item of cart.items) {
    const product = byId.get(item.product.toString());
    if (!product || product.status !== "published") continue;

    const variantId = item.variant ? item.variant.toString() : undefined;
    const variant = variantId
      ? product.variants?.find((candidate) => candidate._id.toString() === variantId)
      : undefined;
    if (variantId && (!variant || !variant.isActive)) continue;

    // The option's own pool is what actually has to cover the quantity;
    // the product rollup mirrors it, so checking both is belt-and-braces
    // against a stale rollup rather than a second source of truth.
    const availableStock = variant ? variant.stock : product.stock;
    if (availableStock < item.qty) {
      throw new ConflictError(
        `Not enough stock for "${product.name}${variant ? ` — ${variant.label}` : ""}" — only ${availableStock} left`,
      );
    }
    lines.push({ item, product, ...(variant ? { variant } : {}) });
  }

  if (lines.length === 0) {
    throw new BadRequestError("None of the items in your cart are available");
  }

  // Totals are computed here — the body's numbers were never trusted.
  // Shipping comes from /dashboard/settings so the placed order matches
  // what the cart and checkout preview showed.
  const totals = computeTotals(
    lines.map(({ item, product, variant }) => ({
      price: variant ? variant.price : product.price,
      qty: item.qty,
    })),
    toShippingRule(settings),
  );

  /* --- coupon: every rule against the live document ---------------- */
  // Validated before any mutation (a bad code must not touch stock);
  // the slot itself is claimed atomically inside the compensation
  // window below, so a failed placement gives it back.
  let application: CouponApplication | null = null;
  if (input.couponCode) {
    application = await validateCouponForOrder(
      input.couponCode,
      actor.id,
      totals.subtotal,
    );
  }
  const billed = application
    ? applyCoupon(totals, application.discountAmount)
    : { discount: 0, total: totals.total };

  const orderNumber = await nextOrderNumber(settings.orderPrefix);

  // First gallery image per product, snapshotted onto the line.
  const images = await ProductImage.find({ product: { $in: productIds } })
    .select("product alt width height")
    .sort({ product: 1, sortOrder: 1 })
    .lean();
  const firstImageByProduct = new Map<string, (typeof images)[number]>();
  for (const image of images) {
    const key = image.product.toString();
    if (!firstImageByProduct.has(key)) firstImageByProduct.set(key, image);
  }

  const items: OrderItemSnapshot[] = lines.map(({ item, product, variant }) => {
    const image = firstImageByProduct.get(product._id.toString());
    return {
      product: product._id,
      name: product.name,
      slug: product.slug,
      // A variant's own SKU wins when it has one — that is the code the
      // warehouse actually picks.
      sku: variant?.sku ?? product.sku,
      price: variant ? variant.price : product.price,
      compareAtPrice: variant
        ? variant.compareAtPrice ?? undefined
        : product.compareAtPrice,
      qty: item.qty,
      imageId: image?._id,
      ...(variant ? { variantId: variant._id, variantLabel: variant.label } : {}),
    };
  });

  /* --- stock: atomic decrement per line, with rollback -------------- */
  const reservations: StockReservation[] = [];
  let cartCleared = false;
  let couponReserved = false;
  let order;
  try {
    for (const { item, product, variant } of lines) {
      // Two array conditions must live in one `$elemMatch`, otherwise
      // they could match different options; the positional `$` in the
      // update then touches exactly the option that was tested.
      const filter = variant
        ? {
            _id: product._id,
            stock: { $gte: item.qty },
            variants: {
              $elemMatch: { _id: variant._id, stock: { $gte: item.qty } },
            },
          }
        : { _id: product._id, stock: { $gte: item.qty } };

      const result = await Product.updateOne(
        filter,
        variant
          ? {
              $inc: {
                stock: -item.qty,
                soldCount: item.qty,
                "variants.$.stock": -item.qty,
              },
            }
          : { $inc: { stock: -item.qty, soldCount: item.qty } },
      );
      if (result.modifiedCount === 0) {
        throw new ConflictError(
          `Not enough stock for "${product.name}${variant ? ` — ${variant.label}` : ""}" — someone else got the last units`,
        );
      }
      reservations.push({
        id: product._id,
        qty: item.qty,
        ...(variant ? { variantId: variant._id } : {}),
      });
    }

    /* --- cart cleared only after stock is secured ------------------- */
    const cleared = await Cart.updateOne(
      { _id: cart._id },
      { $set: { items: [] } },
    );
    if (cleared.modifiedCount === 0) {
      throw new ConflictError("Could not finalize your cart, please try again");
    }
    cartCleared = true;

    /* --- coupon slot claimed atomically (race-safe last redemption) - */
    if (application) {
      await reserveCoupon(application.coupon.id);
      couponReserved = true;
    }

    /* --- order document --------------------------------------------- */
    order = await Order.create({
      orderNumber,
      user: new Types.ObjectId(actor.id),
      items,
      subtotal: totals.subtotal,
      discount: billed.discount,
      ...(application
        ? {
            coupon: {
              code: application.coupon.code,
              discountType: application.coupon.discountType,
              discountValue: application.coupon.discountValue,
              discountAmount: billed.discount,
            },
          }
        : {}),
      shippingFee: totals.shippingFee,
      total: billed.total,
      paymentMethod: input.paymentMethod,
      status: "pending",
      shippingAddress: input.shippingAddress,
      note: input.note,
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      statusHistory: [
        {
          status: "pending",
          at: new Date(),
          by: new Types.ObjectId(actor.id),
          byName: actor.name,
        },
      ],
    });

    await recordActivity({
      actor: actor.id,
      actorRole: actor.role,
      action: "created",
      module: "orders",
      targetId: order._id.toString(),
      targetModel: "Order",
      description: `Placed order ${order.orderNumber} (COD, ৳${billed.total}${
        application
          ? `, coupon ${application.coupon.code} −৳${billed.discount}`
          : ""
      })`,
      metadata: {
        orderNumber: order.orderNumber,
        total: billed.total,
        itemCount: items.length,
        ...(application
          ? { couponCode: application.coupon.code, discount: billed.discount }
          : {}),
      },
      ...meta,
    });
  } catch (error) {
    // Compensation: put back every line already decremented, restore
    // the cart if it had been emptied and release the coupon slot —
    // a failed placement leaves no trace.
    await releaseStock(reservations);
    if (couponReserved && application) {
      await releaseCoupon(application.coupon.id);
    }
    if (cartCleared) {
      await Cart.updateOne({ _id: cart._id }, { $set: { items: cart.items } });
    }

    // Lost the duplicate-insert race: a concurrent retry carrying the
    // same idempotency key created the order first. This attempt's work
    // is already undone above — answer with the winner's order instead
    // of surfacing the index violation. Any other duplicate (order
    // number) still falls through to the caller.
    if (input.idempotencyKey && isDuplicateKeyError(error)) {
      const winner = await Order.findOne({
        user: actor.id,
        idempotencyKey: input.idempotencyKey,
      }).lean();
      if (winner) return toDetail(winner);
    }

    throw error;
  }

  // Ledger (Phase 14 — §8): one `sale` row per line, written after the
  // compensation window so a placement that rolled back never leaves a
  // phantom sale. Best-effort — the order above exists regardless.
  for (const { item, product, variant } of lines) {
    await recordMovementSafe({
      product: product._id.toString(),
      ...(variant
        ? { variantId: variant._id.toString(), variantLabel: variant.label }
        : {}),
      type: "sale",
      delta: -item.qty,
      reason: `Order ${order.orderNumber}`,
      order: order._id.toString(),
      orderNumber: order.orderNumber,
    });
  }

  // View building happens after the compensation window: a hydration
  // hiccup must never restock an order that actually exists.
  //
  // Phase 8: the staff inbox learns about the order (and any line that
  // dropped to the low-stock threshold). notifyStaff never throws, so
  // a notification hiccup cannot fail a committed order.
  await notifyStaff({
    type: "order_placed",
    title: `New order ${order.orderNumber}`,
    body: `${items.length} item${items.length === 1 ? "" : "s"} · ৳${billed.total} · cash on delivery${billed.discount > 0 ? ` (−৳${billed.discount} coupon)` : ""}`,
    link: `/dashboard/orders/${order._id}`,
    metadata: {
      orderId: order._id.toString(),
      orderNumber: order.orderNumber,
      total: billed.total,
    },
  });

  // Phase 15: the customer's own inbox gets the receipt too — a
  // storefront link (customers have no dashboard). notifyUser never
  // throws, same contract as notifyStaff above.
  await notifyUser(order.user.toString(), {
    type: "order_placed",
    title: `Order ${order.orderNumber} received`,
    body: `We've received your order${billed.discount > 0 ? ` (−৳${billed.discount} coupon applied)` : ""} and will confirm it shortly. Payment: cash on delivery.`,
    link: `/orders/${order.orderNumber}`,
    metadata: {
      orderId: order._id.toString(),
      orderNumber: order.orderNumber,
      total: billed.total,
    },
  });

  // Per-product threshold (Phase 13): `$ifNull` keeps rows written
  // before the field existed alerting at the old global default of 5,
  // because a missing path inside `$expr` compares as "not less than".
  const lowStock = await Product.find({
    _id: { $in: lines.map((line) => line.product._id) },
    $expr: {
      $lte: ["$stock", { $ifNull: ["$lowStockThreshold", LOW_STOCK_THRESHOLD] }],
    },
  })
    .select("name stock slug lowStockThreshold")
    .lean();

  for (const product of lowStock) {
    await notifyStaff({
      type: "low_stock",
      title: `Low stock: ${product.name}`,
      body: `Only ${product.stock} unit${product.stock === 1 ? "" : "s"} left after order ${order.orderNumber}.`,
      link: "/dashboard/products",
      metadata: {
        productId: product._id.toString(),
        stock: product.stock,
        orderNumber: order.orderNumber,
      },
    });
  }

  return toDetail(order);
}

/* ------------------------------------------------------------------ */
/* Reads                                                                */
/* ------------------------------------------------------------------ */

/** Paginated history for one customer, newest first. */
export async function listCustomerOrders(
  userId: string,
  query: ListMyOrdersQuery,
): Promise<OrderListResult> {
  await connectDB();

  const filter = { user: userId };
  const [docs, total] = await Promise.all([
    Order.find(filter)
      .sort({ placedAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  return {
    items: docs.map(toSummary),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

/** One order owned by `userId` (404 for other people's orders — no leak). */
export async function getCustomerOrder(
  userId: string,
  orderId: string,
): Promise<OrderDetailView> {
  await connectDB();

  const doc = await Order.findOne({ _id: orderId, user: userId }).lean();
  if (!doc) throw new NotFoundError("Order");

  return toDetail(doc);
}

/** Lookup by human-readable number (confirmation page `/orders/SZ-…`). */
export async function getCustomerOrderByNumber(
  userId: string,
  orderNumber: string,
): Promise<OrderDetailView> {
  await connectDB();

  const doc = await Order.findOne({
    orderNumber: orderNumber.toUpperCase(),
    user: userId,
  }).lean();
  if (!doc) throw new NotFoundError("Order");

  return toDetail(doc);
}

/**
 * Any order by its number (Phase 14) — powers the invoice view, where
 * the *caller* decides who may read: the owning customer (checked by
 * `getCustomerOrderByNumber` first) or staff holding `orders:view`.
 * Never use this on a path that has not done one of those checks.
 */
export async function getOrderByNumber(
  orderNumber: string,
): Promise<OrderDetailView> {
  await connectDB();

  const doc = await Order.findOne({ orderNumber: orderNumber.toUpperCase() }).lean();
  if (!doc) throw new NotFoundError("Order");

  return toDetail(doc);
}

/* ------------------------------------------------------------------ */
/* Stock compensation (shared by customer + admin cancellation)        */
/* ------------------------------------------------------------------ */

/**
 * Puts an order's units back on the shelf: `stock` is restored and the
 * matching `soldCount` is reversed, clamped at zero.
 *
 * Best-effort by design — a product deleted since placement simply
 * matches nothing, and a `soldCount` smaller than `qty` is floored to 0
 * instead of going negative.
 */
/**
 * Puts back `qty` for every line of an order that is being cancelled
 * or returned, appending one `restock` ledger row per pool (Phase 14).
 *
 * Variant lines restore the option's own pool *and* the product rollup
 * — skipping the option would leave the rollup inflated and the option
 * permanently out of stock after a cancel/return cycle.
 */
export async function restockOrderItems(
  items: readonly {
    product: { toString(): string };
    qty: number;
    variantId?: Types.ObjectId;
    variantLabel?: string;
  }[],
  context: { reason: string; order?: string; orderNumber?: string } = {
    reason: "Stock restored",
  },
): Promise<void> {
  for (const item of items) {
    const productId = item.product.toString();

    if (item.variantId) {
      const restored = await Product.updateOne(
        { _id: productId, "variants._id": item.variantId },
        { $inc: { stock: item.qty, "variants.$.stock": item.qty } },
      );
      if (restored.matchedCount === 0) {
        // The option is gone (deleted while the order existed) — the
        // rollup still has to come back.
        await Product.updateOne({ _id: productId }, { $inc: { stock: item.qty } });
      }
    } else {
      await Product.updateOne({ _id: productId }, { $inc: { stock: item.qty } });
    }

    const dec = await Product.updateOne(
      { _id: productId, soldCount: { $gte: item.qty } },
      { $inc: { soldCount: -item.qty } },
    );
    if (dec.modifiedCount === 0) {
      await Product.updateOne(
        { _id: productId, soldCount: { $lt: item.qty } },
        { $set: { soldCount: 0 } },
      );
    }

    // The units are back — say so in the ledger (best-effort: the
    // restock above already happened and must not be rolled back for
    // an audit row).
    await recordMovementSafe({
      product: productId,
      ...(item.variantId
        ? {
            variantId: item.variantId.toString(),
            ...(item.variantLabel ? { variantLabel: item.variantLabel } : {}),
          }
        : {}),
      type: "restock",
      delta: item.qty,
      reason: context.reason,
      ...(context.order ? { order: context.order } : {}),
      ...(context.orderNumber ? { orderNumber: context.orderNumber } : {}),
    });
  }
}

/* ------------------------------------------------------------------ */
/* Customer cancellation                                                */
/* ------------------------------------------------------------------ */

/**
 * Cancels the customer's own order while it is still `pending`.
 *
 * The transition is applied with a conditional update
 * (`status: "pending"` in the filter), so two concurrent cancels cannot
 * double-restock: only the winner of the race touches stock.
 */
export async function cancelOrder(
  actor: AuthContext,
  orderId: string,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<OrderDetailView> {
  await connectDB();

  const existing = await Order.findOne({ _id: orderId, user: actor.id }).lean();
  if (!existing) throw new NotFoundError("Order");

  // The schema enum guarantees the stored value is a known status; the
  // cast narrows `string` → `OrderStatus` for the state machine.
  if (!isCustomerCancellable(existing.status as OrderStatus)) {
    throw new ConflictError(
      "Only pending orders can be cancelled — contact support for help with this order",
    );
  }

  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    { _id: orderId, user: actor.id, status: "pending" },
    {
      $set: { status: "cancelled" },
      $push: {
        statusHistory: {
          status: "cancelled",
          at: now,
          by: new Types.ObjectId(actor.id),
          byName: actor.name,
          note: "Cancelled by customer",
        },
      },
    },
    { returnDocument: "after" },
  );

  if (!updated) {
    // Lost the race to a concurrent cancel or an admin transition.
    const fresh = await Order.findOne({ _id: orderId, user: actor.id }).lean();
    if (!fresh) throw new NotFoundError("Order");
    throw new ConflictError("This order can no longer be cancelled");
  }

  // Restock: reverse the placement decrements (best-effort — the product
  // may have been deleted since, which simply matches nothing).
  await restockOrderItems(updated.items, {
    reason: `Order ${updated.orderNumber} cancelled by customer`,
    order: updated._id.toString(),
    orderNumber: updated.orderNumber,
  });

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "status_changed",
    module: "orders",
    targetId: updated._id.toString(),
    targetModel: "Order",
    description: `Customer cancelled order ${updated.orderNumber}`,
    metadata: { from: "pending", to: "cancelled", by: "customer" },
    ...meta,
  });

  await notifyStaff({
    type: "order_cancelled",
    title: `Order ${updated.orderNumber} cancelled`,
    body: `${actor.name} cancelled this order before it was confirmed.`,
    link: `/dashboard/orders/${updated._id}`,
    metadata: {
      orderId: updated._id.toString(),
      orderNumber: updated.orderNumber,
      by: "customer",
    },
  });

  // Phase 15: a confirmation row in the customer's own inbox — the
  // action was theirs, the record is now shared by both sides.
  await notifyUser(updated.user.toString(), {
    type: "order_cancelled",
    title: `Order ${updated.orderNumber} cancelled`,
    body: `You cancelled this order. Nothing will be shipped and no cash will be collected.`,
    link: `/orders/${updated.orderNumber}`,
    metadata: {
      orderId: updated._id.toString(),
      orderNumber: updated.orderNumber,
      by: "customer",
    },
  });

  return toDetail(updated);
}

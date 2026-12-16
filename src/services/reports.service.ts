import type { Types } from "mongoose";

import { BadRequestError } from "@/lib/errors/api-error";
import { connectDB } from "@/lib/db";
import { CodSettlement } from "@/models/CodSettlement";
import { Order } from "@/models/Order";
import { Shipment } from "@/models/Shipment";
import {
  MAX_REPORT_SPAN_DAYS,
  type SalesReportQuery,
  type ReportPeriod,
} from "@/lib/validations/reports.schema";

/**
 * Staff reports (Phase 15 — §13) — four live aggregates over the real
 * order and shipment collections. Like the Phase 8 analytics report
 * there is no cache and no precomputation: every number is computed
 * from what the collections contain at request time.
 *
 * Conventions (kept consistent across all four reports):
 * - **Revenue excludes cancelled orders** (a cancelled order earned
 *   nothing) — the same rule as `analytics.service`, so the dashboards
 *   never disagree with each other. Status breakdowns keep every row.
 * - Buckets and windows are **UTC** calendar boundaries; time-series
 *   buckets are zero-filled (an empty week is an honest `0`).
 * - Money is rounded to 2 decimals on the way out (float sums of
 *   float sums drift).
 * - The courier report reads *shipments* (booking/delivery facts), the
 *   COD report reads *orders* (money facts) — each number is counted
 *   from the collection that owns it. Since Phase 16 the COD report
 *   additionally reconciles against the real `cod_settlements` rows
 *   (the `settlements` block), which are read *only* there: no other
 *   report invents settlement state.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Order statuses where COD cash has not been collected yet. */
const COD_OPEN_STATUSES = ["pending", "confirmed", "processing", "shipped"];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** `YYYY-MM-DD` for a UTC midnight. */
function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** UTC midnight of the day containing `date`. */
function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/** Parses a strict `YYYY-MM-DD` query value as a UTC midnight. */
function parseUtcDay(value: string, field: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestError(`${field} must be a calendar date (YYYY-MM-DD)`);
  }
  return date;
}

/* ------------------------------------------------------------------ */
/* Sales time-series (weekly / monthly / yearly)                       */
/* ------------------------------------------------------------------ */

export interface SalesBucket {
  /** Bucket start: `YYYY-MM-DD` (weekly), `YYYY-MM` (monthly), `YYYY` (yearly). */
  period: string;
  /** Non-cancelled order totals in the bucket. */
  revenue: number;
  /** Non-cancelled orders placed in the bucket. */
  orders: number;
  cancelledOrders: number;
  /** Coupon discount given on the non-cancelled orders. */
  discount: number;
}

export interface SalesReport {
  period: ReportPeriod;
  since: Date;
  /** Exclusive end of the window. */
  until: Date;
  generatedAt: Date;
  summary: {
    revenue: number;
    orders: number;
    cancelledOrders: number;
    discount: number;
    /** `revenue / orders`, 0 when there are no orders. */
    aov: number;
  };
  buckets: SalesBucket[];
}

function defaultWindow(period: ReportPeriod): { since: Date; until: Date } {
  const now = new Date();
  const until = startOfUtcDay(now);

  if (period === "weekly") {
    // 12 whole weeks including the current one. Align to the Monday of
    // THIS week first, then step back 11 weeks — and close the window
    // at the next Monday. Anchoring to `today - 11 weeks` instead (the
    // old code) lands on some weekday of last week, so the zero-fill
    // walk produced 13 buckets on every day except Monday.
    const daysSinceMonday = (until.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
    const monday = new Date(until.getTime() - daysSinceMonday * DAY_MS);
    return {
      since: new Date(monday.getTime() - 11 * 7 * DAY_MS),
      until: new Date(monday.getTime() + 7 * DAY_MS),
    };
  }

  if (period === "monthly") {
    const first = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1),
    );
    return {
      since: first,
      until: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
    };
  }

  // yearly: 5 calendar years including the current one.
  return {
    since: new Date(Date.UTC(now.getUTCFullYear() - 4, 0, 1)),
    until: new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1)),
  };
}

/** First bucket boundary at or before `date` for the period. */
function alignToBucket(date: Date, period: ReportPeriod): Date {
  if (period === "yearly") {
    return new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  }
  if (period === "monthly") {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  }
  // weekly: UTC Monday of the containing week.
  const day = date.getUTCDay(); // 0 = Sunday
  const daysSinceMonday = (day + 6) % 7;
  return startOfUtcDay(
    new Date(date.getTime() - daysSinceMonday * DAY_MS),
  );
}

/** Advances one bucket (UTC). */
function nextBucket(date: Date, period: ReportPeriod): Date {
  if (period === "yearly") {
    return new Date(Date.UTC(date.getUTCFullYear() + 1, 0, 1));
  }
  if (period === "monthly") {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  }
  return new Date(date.getTime() + 7 * DAY_MS);
}

function bucketLabel(date: Date, period: ReportPeriod): string {
  if (period === "yearly") return String(date.getUTCFullYear());
  if (period === "monthly") return ymd(date).slice(0, 7);
  return ymd(date);
}

/**
 * Sales over time, bucketed weekly / monthly / yearly.
 *
 * One grouped aggregation over `orders.placedAt` (indexed), then a
 * zero-fill walk so the chart never shows a gap where an empty period
 * belongs. Optional `from` / `to` override the default window; the
 * span cap rejects pathological ranges with a 400.
 */
export async function getSalesReport(
  query: SalesReportQuery,
): Promise<SalesReport> {
  await connectDB();

  const defaults = defaultWindow(query.period);
  const since = query.from ? parseUtcDay(query.from, "from") : defaults.since;
  const untilRaw = query.to ? parseUtcDay(query.to, "to") : defaults.until;
  // An inclusive `to` covers that whole UTC day.
  const until =
    query.to ? new Date(untilRaw.getTime() + DAY_MS) : defaults.until;

  if (until.getTime() - since.getTime() <= 0) {
    throw new BadRequestError("`to` must not be before `from`");
  }
  if (until.getTime() - since.getTime() > MAX_REPORT_SPAN_DAYS * DAY_MS) {
    throw new BadRequestError(
      `The report window may span at most ${MAX_REPORT_SPAN_DAYS} days`,
    );
  }

  const unit =
    query.period === "weekly"
      ? "week"
      : query.period === "monthly"
        ? "month"
        : "year";

  const rows = await Order.aggregate<{
    _id: Date;
    revenue: number;
    orders: number;
    cancelledOrders: number;
    discount: number;
  }>([
    { $match: { placedAt: { $gte: since, $lt: until } } },
    {
      $group: {
        _id: {
          $dateTrunc: {
            date: "$placedAt",
            unit,
            ...(unit === "week" ? { startOfWeek: "Monday" } : {}),
          },
        },
        revenue: {
          $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 0, "$total"] },
        },
        orders: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 0, 1] } },
        cancelledOrders: {
          $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
        },
        discount: {
          $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 0, "$discount"] },
        },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const byStart = new Map(rows.map((row) => [row._id.toISOString(), row]));

  // Zero-fill from the first bucket boundary inside the window.
  const buckets: SalesBucket[] = [];
  for (
    let cursor = alignToBucket(since, query.period);
    cursor.getTime() < until.getTime();
    cursor = nextBucket(cursor, query.period)
  ) {
    const row = byStart.get(cursor.toISOString());
    buckets.push({
      period: bucketLabel(cursor, query.period),
      revenue: round2(row?.revenue ?? 0),
      orders: row?.orders ?? 0,
      cancelledOrders: row?.cancelledOrders ?? 0,
      discount: round2(row?.discount ?? 0),
    });
  }

  const summary = buckets.reduce(
    (acc, bucket) => ({
      revenue: acc.revenue + bucket.revenue,
      orders: acc.orders + bucket.orders,
      cancelledOrders: acc.cancelledOrders + bucket.cancelledOrders,
      discount: acc.discount + bucket.discount,
    }),
    { revenue: 0, orders: 0, cancelledOrders: 0, discount: 0 },
  );

  return {
    period: query.period,
    since,
    until,
    generatedAt: new Date(),
    summary: {
      revenue: round2(summary.revenue),
      orders: summary.orders,
      cancelledOrders: summary.cancelledOrders,
      discount: round2(summary.discount),
      aov: summary.orders > 0 ? round2(summary.revenue / summary.orders) : 0,
    },
    buckets,
  };
}

/* ------------------------------------------------------------------ */
/* Revenue by category                                                 */
/* ------------------------------------------------------------------ */

export interface CategoryRevenue {
  /** `null` for the "Uncategorized" bucket. */
  categoryId: string | null;
  name: string;
  qty: number;
  revenue: number;
  /** Share of the total, 0–100, rounded to one decimal. */
  share: number;
}

export interface RevenueByCategoryReport {
  generatedAt: Date;
  totalRevenue: number;
  totalQty: number;
  categories: CategoryRevenue[];
}

/**
 * Revenue per category from non-cancelled orders.
 *
 * The join runs `order item → product → category` at report time:
 * order snapshots carry the product reference (not a category copy), so
 * a category rename or move is reflected immediately. The trade-off is
 * deliberate and documented — a **deleted** product (or one whose
 * category was removed) lands in "Uncategorized" rather than keeping a
 * historical copy, and the split reflects each product's *current*
 * category, not the one it had on the day of sale.
 */
export async function getRevenueByCategory(): Promise<RevenueByCategoryReport> {
  await connectDB();

  const rows = await Order.aggregate<{
    _id: Types.ObjectId | null;
    name: string;
    qty: number;
    revenue: number;
  }>([
    { $match: { status: { $ne: "cancelled" }, "items.0": { $exists: true } } },
    { $unwind: "$items" },
    {
      $lookup: {
        from: "products",
        localField: "items.product",
        foreignField: "_id",
        as: "product",
      },
    },
    { $unwind: { path: "$product", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "categories",
        localField: "product.category",
        foreignField: "_id",
        as: "category",
      },
    },
    { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: "$category._id",
        name: { $first: { $ifNull: ["$category.name", "Uncategorized"] } },
        qty: { $sum: "$items.qty" },
        revenue: { $sum: { $multiply: ["$items.price", "$items.qty"] } },
      },
    },
    { $sort: { revenue: -1, name: 1 } },
  ]);

  const totalRevenue = rows.reduce((sum, row) => sum + row.revenue, 0);
  const totalQty = rows.reduce((sum, row) => sum + row.qty, 0);

  return {
    generatedAt: new Date(),
    totalRevenue: round2(totalRevenue),
    totalQty,
    categories: rows.map((row) => ({
      categoryId: row._id ? row._id.toString() : null,
      name: row.name,
      qty: row.qty,
      revenue: round2(row.revenue),
      share:
        totalRevenue > 0 ? round1((row.revenue / totalRevenue) * 100) : 0,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Courier performance                                                 */
/* ------------------------------------------------------------------ */

export interface CourierStats {
  courier: string;
  booked: number;
  delivered: number;
  failed: number;
  /** Booked shipments that are neither delivered nor failed yet. */
  inTransit: number;
  /** `delivered / booked` as a percentage, 0–100, one decimal. */
  deliveryRate: number;
  /** Mean `bookedAt → deliveredAt` over delivered shipments, hours. */
  avgDeliveryHours: number | null;
}

export interface CourierPerformanceReport {
  generatedAt: Date;
  couriers: CourierStats[];
  totals: {
    booked: number;
    delivered: number;
    failed: number;
    inTransit: number;
    deliveryRate: number;
    avgDeliveryHours: number | null;
  };
}

/**
 * Per-courier booking outcomes and delivery speed, straight from the
 * shipment rows (the collection that owns those facts).
 *
 * `failed` counts shipments a courier gave up on; `inTransit` is the
 * honest remainder (booked − delivered − failed), so a new terminal
 * status cannot silently vanish from the table. The average delivery
 * time only includes delivered shipments that carry a `deliveredAt`.
 */
export async function getCourierPerformance(): Promise<CourierPerformanceReport> {
  await connectDB();

  const rows = await Shipment.aggregate<{
    _id: string;
    booked: number;
    delivered: number;
    failed: number;
    avgDeliveryHours: number | null;
  }>([
    {
      $group: {
        _id: "$courier",
        booked: { $sum: 1 },
        delivered: { $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] } },
        failed: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
        avgDeliveryHours: {
          $avg: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "delivered"] },
                  { $ifNull: ["$deliveredAt", false] },
                ],
              },
              { $divide: [{ $subtract: ["$deliveredAt", "$bookedAt"] }, HOUR_MS] },
              null,
            ],
          },
        },
      },
    },
    { $sort: { booked: -1, _id: 1 } },
  ]);

  const couriers: CourierStats[] = rows.map((row) => {
    const inTransit = row.booked - row.delivered - row.failed;
    const hours =
      row.avgDeliveryHours === null || row.avgDeliveryHours < 0
        ? null
        : row.avgDeliveryHours;
    return {
      courier: row._id,
      booked: row.booked,
      delivered: row.delivered,
      failed: row.failed,
      inTransit,
      deliveryRate:
        row.booked > 0 ? round1((row.delivered / row.booked) * 100) : 0,
      avgDeliveryHours: hours === null ? null : round1(hours),
    };
  });

  const totals = couriers.reduce(
    (acc, courier) => ({
      booked: acc.booked + courier.booked,
      delivered: acc.delivered + courier.delivered,
      failed: acc.failed + courier.failed,
      inTransit: acc.inTransit + courier.inTransit,
      deliveredHoursSum:
        acc.deliveredHoursSum +
        (courier.avgDeliveryHours === null
          ? 0
          : courier.avgDeliveryHours * courier.delivered),
      deliveredWithTime:
        acc.deliveredWithTime +
        (courier.avgDeliveryHours === null ? 0 : courier.delivered),
    }),
    {
      booked: 0,
      delivered: 0,
      failed: 0,
      inTransit: 0,
      deliveredHoursSum: 0,
      deliveredWithTime: 0,
    },
  );

  return {
    generatedAt: new Date(),
    couriers,
    totals: {
      booked: totals.booked,
      delivered: totals.delivered,
      failed: totals.failed,
      inTransit: totals.inTransit,
      deliveryRate:
        totals.booked > 0
          ? round1((totals.delivered / totals.booked) * 100)
          : 0,
      avgDeliveryHours:
        totals.deliveredWithTime > 0
          ? round1(totals.deliveredHoursSum / totals.deliveredWithTime)
          : null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* COD settlement                                                      */
/* ------------------------------------------------------------------ */

export interface CodStatusRow {
  status: string;
  orders: number;
  value: number;
}

export interface CodBucket {
  orders: number;
  value: number;
}

export interface CodSettlementReport {
  generatedAt: Date;
  summary: {
    orders: number;
    value: number;
    /** Open orders — cash the courier still collects on delivery. */
    collectible: CodBucket;
    /** Delivered orders — cash the courier holds and remits. */
    awaitingRemittance: CodBucket;
    /** Cancelled / returned orders — nothing to settle. */
    noSettlement: CodBucket;
  };
  byStatus: CodStatusRow[];
  /**
   * Reconciliation against the real `cod_settlements` rows (Phase 16):
   * buckets counted from the records themselves, plus `unrecorded` —
   * COD orders that *should* carry a row (still in flight or delivered)
   * but don't, i.e. the honest gap between classification and record.
   * `remitted` here means staff confirmed the payout; nothing is ever
   * counted as remitted without that confirmation.
   */
  settlements: {
    open: CodBucket;
    collected: CodBucket;
    remitted: CodBucket;
    void: CodBucket;
    unrecorded: CodBucket;
  };
}

/**
 * Cash-on-delivery exposure, grouped by order status.
 *
 * Only `cod` exists as a payment method today, so every order is a COD
 * order — the filter stays explicit anyway so the report keeps its
 * meaning when a second method arrives. The three summary buckets are
 * a *classification over the raw per-status rows*; no money is invented
 * and nothing is marked as already remitted.
 *
 * The `settlements` block (Phase 16) reconciles that classification
 * against the real `cod_settlements` records: what the courier has
 * collected, what staff confirmed as remitted, what was voided — and
 * `unrecorded`, the orders in flight or delivered that carry no
 * settlement row at all (a booking whose best-effort insert failed).
 */
export async function getCodSettlementReport(): Promise<CodSettlementReport> {
  await connectDB();

  const rows = await Order.aggregate<{ _id: string; orders: number; value: number }>(
    [
      { $match: { paymentMethod: "cod" } },
      {
        $group: {
          _id: "$status",
          orders: { $sum: 1 },
          value: { $sum: "$total" },
        },
      },
      { $sort: { _id: 1 } },
    ],
  );

  const collectible = { orders: 0, value: 0 };
  const awaitingRemittance = { orders: 0, value: 0 };
  const noSettlement = { orders: 0, value: 0 };

  for (const row of rows) {
    const bucket = COD_OPEN_STATUSES.includes(row._id)
      ? collectible
      : row._id === "delivered"
        ? awaitingRemittance
        // Unknown future statuses (and cancelled/returned) settle to
        // nothing — they keep their own row visible below either way.
        : noSettlement;
    bucket.orders += row.orders;
    bucket.value += row.value;
  }

  // Reconciliation against the real settlement records (Phase 16).
  const [settlementRows, recordedOrderIds] = await Promise.all([
    CodSettlement.aggregate<{ _id: string; orders: number; value: number }>([
      { $group: { _id: "$status", orders: { $sum: 1 }, value: { $sum: "$amount" } } },
    ]),
    CodSettlement.distinct("order"),
  ]);

  const settlementBuckets = new Map(
    settlementRows.map((row) => [
      row._id,
      { orders: row.orders, value: round2(row.value) },
    ]),
  );
  const emptyBucket = (): CodBucket => ({ orders: 0, value: 0 });

  // An order should carry a row from the moment its shipment is
  // booked until it ends: in flight or delivered. Cancelled/returned
  // orders need nothing (their hook voids any row), so a missing row
  // there is not a gap.
  const gapOrders = await Order.find({
    paymentMethod: "cod",
    status: { $in: [...COD_OPEN_STATUSES, "delivered"] },
    _id: { $nin: recordedOrderIds },
  })
    .select("total")
    .lean();

  return {
    generatedAt: new Date(),
    summary: {
      orders: rows.reduce((sum, row) => sum + row.orders, 0),
      value: round2(rows.reduce((sum, row) => sum + row.value, 0)),
      collectible: {
        orders: collectible.orders,
        value: round2(collectible.value),
      },
      awaitingRemittance: {
        orders: awaitingRemittance.orders,
        value: round2(awaitingRemittance.value),
      },
      noSettlement: {
        orders: noSettlement.orders,
        value: round2(noSettlement.value),
      },
    },
    byStatus: rows.map((row) => ({
      status: row._id,
      orders: row.orders,
      value: round2(row.value),
    })),
    settlements: {
      open: settlementBuckets.get("open") ?? emptyBucket(),
      collected: settlementBuckets.get("collected") ?? emptyBucket(),
      remitted: settlementBuckets.get("remitted") ?? emptyBucket(),
      void: settlementBuckets.get("void") ?? emptyBucket(),
      unrecorded: {
        orders: gapOrders.length,
        value: round2(
          gapOrders.reduce((sum, order) => sum + order.total, 0),
        ),
      },
    },
  };
}

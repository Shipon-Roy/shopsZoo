import { PAGINATION, PRODUCT_STATUSES } from "@/config/constants";
import type { AuthContext } from "@/lib/auth/guards";
import { USER_ROLES } from "@/lib/auth/types";
import { connectDB } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { CodSettlement } from "@/models/CodSettlement";
import { Order } from "@/models/Order";
import { Product } from "@/models/Product";
import { Review } from "@/models/Review";
import { Role } from "@/models/Role";
import { Shipment } from "@/models/Shipment";
import { User } from "@/models/User";

import { listActivityLogs, type ActivityLogRow } from "./activity-log.service";
import {
  getAnalyticsReport,
  type AnalyticsReport,
} from "./analytics.service";
import { listCouponsAdmin } from "./coupons.service";
import {
  listNotifications,
  unreadCount,
  type NotificationRow,
} from "./notifications.service";
import {
  listOrdersAdmin,
  type AdminOrderSummaryView,
} from "./orders-admin.service";

/**
 * Dashboard overview (landing page at `/dashboard`).
 *
 * Every widget is built from live collections — no cached counters, no
 * fixtures and no cross-module inference. Authorization is applied *before*
 * any query runs: a widget a moderator may not read is never fetched, so
 * the overview can expose only what the caller's permissions already allow.
 *
 * The overview intentionally reuses the module services (`getAnalyticsReport`,
 * `listOrdersAdmin`, `listCouponsAdmin`, `listNotifications`, etc.) so its
 * numbers agree with the dedicated pages instead of duplicating their rules.
 */

const OVERVIEW_WINDOW_DAYS = 30;
const RECENT_ORDERS_LIMIT = 6;
const RECENT_FEED_LIMIT = 5;
const LOW_STOCK_WATCHLIST_LIMIT = 5;
/** Mirrors `Product.lowStockThreshold` default for pre-Phase-13 docs. */
const DEFAULT_LOW_STOCK_THRESHOLD = 5;

export interface OverviewOrderStatusCounts {
  all: number;
  pending: number;
  confirmed: number;
  processing: number;
  shipped: number;
  delivered: number;
  cancelled: number;
  returned: number;
}

export interface OverviewOrders {
  statusCounts: OverviewOrderStatusCounts;
  recent: AdminOrderSummaryView[];
}

export interface OverviewProductStatusCounts {
  total: number;
  draft: number;
  published: number;
  archived: number;
}

export interface OverviewLowStockProduct {
  id: string;
  name: string;
  slug: string;
  stock: number;
  lowStockThreshold: number;
}

export interface OverviewProducts {
  statusCounts: OverviewProductStatusCounts;
  /** Published products still in stock but at or below their threshold. */
  lowStock: number;
  /** Published products with zero stock. */
  outOfStock: number;
  /** Products waiting for a `products:approve` decision. */
  pendingApproval: number;
  watchlist: OverviewLowStockProduct[];
}

export interface OverviewCustomers {
  total: number;
  blocked: number;
}

export interface OverviewReviews {
  total: number;
  pending: number;
}

export interface OverviewShipments {
  total: number;
  active: number;
  booked: number;
  inTransit: number;
  outForDelivery: number;
  delivered: number;
  failed: number;
}

export interface OverviewSettlements {
  openCount: number;
  openAmount: number;
  collectedCount: number;
  collectedAmount: number;
  remittedCount: number;
  remittedAmount: number;
}

export interface OverviewCourier {
  shipments: OverviewShipments;
  settlements: OverviewSettlements;
}

export interface OverviewCoupons {
  active: number;
}

export interface OverviewNotifications {
  unread: number;
  recent: NotificationRow[];
}

export interface DashboardOverview {
  /** `analytics:view` — last 30 UTC days, cancelled orders excluded. */
  analytics: AnalyticsReport | null;
  /** `orders:view` — all-time status counts plus the newest orders. */
  orders: OverviewOrders | null;
  /** `products:view` — catalogue totals, stock watchlist and approvals. */
  products: OverviewProducts | null;
  /** `customers:view` — customer-role accounts only. */
  customers: OverviewCustomers | null;
  /** `reviews:view` — moderation totals. */
  reviews: OverviewReviews | null;
  /** `courier:view` — shipment pipeline and COD settlement ledger. */
  courier: OverviewCourier | null;
  /** `coupons:view` — currently redeemable coupons. */
  coupons: OverviewCoupons | null;
  /** `notifications:view` — the caller's own inbox. */
  notifications: OverviewNotifications | null;
  /** `activity_logs:view` — newest audit rows. */
  activity: ActivityLogRow[] | null;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Section loaders (each only runs after its permission is confirmed)  */
/* ------------------------------------------------------------------ */

async function loadOrdersOverview(): Promise<OverviewOrders> {
  const [statusAgg, listing] = await Promise.all([
    Order.aggregate<{ _id: string; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    listOrdersAdmin({
      status: "all",
      page: PAGINATION.DEFAULT_PAGE,
      limit: RECENT_ORDERS_LIMIT,
    }),
  ]);

  const byStatus = new Map(statusAgg.map((row) => [row._id, row.count]));
  const statusCounts: OverviewOrderStatusCounts = {
    all: statusAgg.reduce((sum, row) => sum + row.count, 0),
    pending: byStatus.get("pending") ?? 0,
    confirmed: byStatus.get("confirmed") ?? 0,
    processing: byStatus.get("processing") ?? 0,
    shipped: byStatus.get("shipped") ?? 0,
    delivered: byStatus.get("delivered") ?? 0,
    cancelled: byStatus.get("cancelled") ?? 0,
    returned: byStatus.get("returned") ?? 0,
  };

  return { statusCounts, recent: listing.items };
}

interface ProductFacetResult {
  byStatus: { _id: string; count: number }[];
  inventory: { outOfStock: number; lowStock: number }[];
  pendingApproval: { count: number }[];
}

async function loadProductsOverview(): Promise<OverviewProducts> {
  const [catalog] = await Product.aggregate<ProductFacetResult>([
    {
      $facet: {
        byStatus: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        inventory: [
          { $match: { status: "published" } },
          {
            $group: {
              _id: null,
              outOfStock: {
                $sum: { $cond: [{ $lte: ["$stock", 0] }, 1, 0] },
              },
              lowStock: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $gt: ["$stock", 0] },
                        {
                          $lte: [
                            "$stock",
                            {
                              $ifNull: [
                                "$lowStockThreshold",
                                DEFAULT_LOW_STOCK_THRESHOLD,
                              ],
                            },
                          ],
                        },
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ],
        pendingApproval: [
          { $match: { "approval.status": "pending" } },
          { $count: "count" },
        ],
      },
    },
  ]);

  const statusMap = new Map(
    (catalog?.byStatus ?? []).map((row) => [row._id, row.count]),
  );
  const statusCounts: OverviewProductStatusCounts = {
    total: (catalog?.byStatus ?? []).reduce((sum, row) => sum + row.count, 0),
    draft: 0,
    published: 0,
    archived: 0,
  };
  for (const status of PRODUCT_STATUSES) {
    statusCounts[status] = statusMap.get(status) ?? 0;
  }

  const inventory = catalog?.inventory[0];
  const outOfStock = inventory?.outOfStock ?? 0;
  const lowStock = inventory?.lowStock ?? 0;

  const watchlistDocs = await Product.find({
    status: "published",
    $expr: {
      $lte: [
        "$stock",
        { $ifNull: ["$lowStockThreshold", DEFAULT_LOW_STOCK_THRESHOLD] },
      ],
    },
  })
    .select("name slug stock lowStockThreshold")
    .sort({ stock: 1, name: 1 })
    .limit(LOW_STOCK_WATCHLIST_LIMIT)
    .lean();

  const watchlist: OverviewLowStockProduct[] = watchlistDocs.map((doc) => ({
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    stock: doc.stock,
    lowStockThreshold: doc.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD,
  }));

  return {
    statusCounts,
    lowStock,
    outOfStock,
    pendingApproval: catalog?.pendingApproval[0]?.count ?? 0,
    watchlist,
  };
}

async function loadCustomersOverview(): Promise<OverviewCustomers> {
  const role = await Role.findOne({ key: USER_ROLES.CUSTOMER })
    .select("_id")
    .lean();
  if (!role) return { total: 0, blocked: 0 };

  const [row] = await User.aggregate<{
    _id: null;
    total: number;
    blocked: number;
  }>([
    { $match: { role: role._id } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        blocked: { $sum: { $cond: ["$isBlocked", 1, 0] } },
      },
    },
  ]);

  return { total: row?.total ?? 0, blocked: row?.blocked ?? 0 };
}

async function loadReviewsOverview(): Promise<OverviewReviews> {
  const statusAgg = await Review.aggregate<{ _id: string; count: number }>([
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const byStatus = new Map(statusAgg.map((row) => [row._id, row.count]));

  return {
    total: statusAgg.reduce((sum, row) => sum + row.count, 0),
    pending: byStatus.get("pending") ?? 0,
  };
}

async function loadCourierOverview(): Promise<OverviewCourier> {
  const [shipmentAgg, settlementAgg] = await Promise.all([
    Shipment.aggregate<{ _id: string; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    CodSettlement.aggregate<{ _id: string; count: number; amount: number }>([
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          amount: { $sum: "$amount" },
        },
      },
    ]),
  ]);

  const shipmentsByStatus = new Map(
    shipmentAgg.map((row) => [row._id, row.count]),
  );
  const booked = shipmentsByStatus.get("booked") ?? 0;
  const inTransit = shipmentsByStatus.get("in_transit") ?? 0;
  const outForDelivery = shipmentsByStatus.get("out_for_delivery") ?? 0;
  const delivered = shipmentsByStatus.get("delivered") ?? 0;
  const failed = shipmentsByStatus.get("failed") ?? 0;

  const settlementsByStatus = new Map(
    settlementAgg.map((row) => [row._id, row]),
  );
  const open = settlementsByStatus.get("open");
  const collected = settlementsByStatus.get("collected");
  const remitted = settlementsByStatus.get("remitted");

  return {
    shipments: {
      total: shipmentAgg.reduce((sum, row) => sum + row.count, 0),
      active: booked + inTransit + outForDelivery,
      booked,
      inTransit,
      outForDelivery,
      delivered,
      failed,
    },
    settlements: {
      openCount: open?.count ?? 0,
      openAmount: roundMoney(open?.amount ?? 0),
      collectedCount: collected?.count ?? 0,
      collectedAmount: roundMoney(collected?.amount ?? 0),
      remittedCount: remitted?.count ?? 0,
      remittedAmount: roundMoney(remitted?.amount ?? 0),
    },
  };
}

async function loadCouponsOverview(): Promise<OverviewCoupons> {
  // Reuses the module's own "active" filter (enabled, in window, quota left)
  // so the overview badge can never drift from `/dashboard/coupons`.
  const { meta } = await listCouponsAdmin({
    status: "active",
    page: PAGINATION.DEFAULT_PAGE,
    limit: 1,
  });
  return { active: meta.total };
}

async function loadNotificationsOverview(
  actorId: string,
): Promise<OverviewNotifications> {
  const [unread, listing] = await Promise.all([
    unreadCount(actorId),
    listNotifications(actorId, {
      status: "all",
      page: PAGINATION.DEFAULT_PAGE,
      limit: RECENT_FEED_LIMIT,
    }),
  ]);
  return { unread, recent: listing.items };
}

/* ------------------------------------------------------------------ */
/* Public entry point                                                  */
/* ------------------------------------------------------------------ */

/**
 * Loads every overview widget the actor is allowed to see.
 *
 * Permission checks happen here (server-side, against the fresh database
 * role/permission snapshot on `actor`) and queries are launched in parallel;
 * unauthorized sections resolve to `null` without touching their collections.
 */
export async function getDashboardOverview(
  actor: AuthContext,
): Promise<DashboardOverview> {
  await connectDB();

  const can = (module: Parameters<typeof hasPermission>[2], action: Parameters<typeof hasPermission>[3]) =>
    hasPermission(actor.role, actor.permissions, module, action);

  const [
    analytics,
    orders,
    products,
    customers,
    reviews,
    courier,
    coupons,
    notifications,
    activity,
  ] = await Promise.all([
    can("analytics", "view")
      ? getAnalyticsReport({ days: OVERVIEW_WINDOW_DAYS })
      : Promise.resolve(null),
    can("orders", "view") ? loadOrdersOverview() : Promise.resolve(null),
    can("products", "view") ? loadProductsOverview() : Promise.resolve(null),
    can("customers", "view") ? loadCustomersOverview() : Promise.resolve(null),
    can("reviews", "view") ? loadReviewsOverview() : Promise.resolve(null),
    can("courier", "view") ? loadCourierOverview() : Promise.resolve(null),
    can("coupons", "view") ? loadCouponsOverview() : Promise.resolve(null),
    can("notifications", "view")
      ? loadNotificationsOverview(actor.id)
      : Promise.resolve(null),
    can("activity_logs", "view")
      ? listActivityLogs({
          page: PAGINATION.DEFAULT_PAGE,
          limit: RECENT_FEED_LIMIT,
        }).then((result) => result.items)
      : Promise.resolve(null),
  ]);

  return {
    analytics,
    orders,
    products,
    customers,
    reviews,
    courier,
    coupons,
    notifications,
    activity,
  };
}

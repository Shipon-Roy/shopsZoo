/** Application-wide constants shared by the storefront and the dashboard. */

export const APP_NAME = "ShopsZoo";

/**
 * Checkout shipping defaults: a flat fee, waived above an order subtotal.
 *
 * These values seed `STORE_SETTINGS_DEFAULTS` (editable at
 * /dashboard/settings); they stay as the fallback whenever no settings row
 * exists yet and for code paths without a database read.
 */
export const SHIPPING = {
  FEE: 60,
  FREE_OVER: 5000,
} as const;

/** Shown/enforced when ordering is paused and no custom message is saved. */
export const ORDERS_PAUSED_MESSAGE =
  "We are not accepting new orders right now. Please check back soon.";

/** Default storefront/checkout details used before /dashboard/settings is saved. */
export const STORE_SETTINGS_DEFAULTS = {
  storeName: APP_NAME,
  tagline: "Fashion, electronics, home essentials and more — one catalogue, one checkout.",
  supportEmail: "",
  supportPhone: "",
  address: "",
  announcement: "",
  shippingFee: SHIPPING.FEE,
  freeShippingThreshold: SHIPPING.FREE_OVER,
  orderPrefix: "SZ",
  ordersPaused: false,
  ordersPausedMessage: "",
  facebookUrl: "",
  instagramUrl: "",
  twitterUrl: "",
  youtubeUrl: "",
} as const;

export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 12,
  MAX_LIMIT: 100,
} as const;

/** Upload constraints for product/category/brand images (MongoDB GridFS-free Buffer storage). */
export const IMAGE_UPLOAD = {
  MAX_SIZE_BYTES: 2 * 1024 * 1024, // 2 MB per image
  MAX_IMAGES_PER_PRODUCT: 8,
  ALLOWED_MIME_TYPES: [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
  ],
  ALLOWED_EXTENSIONS: [".jpg", ".jpeg", ".png", ".webp", ".gif"],
} as const;

/** Allowed sort keys for product listing (Phase 3). */
export const PRODUCT_SORT_OPTIONS = [
  "newest",
  "price_asc",
  "price_desc",
  "popular",
] as const;

export type ProductSort = (typeof PRODUCT_SORT_OPTIONS)[number];

/**
 * Product lifecycle states. Only `published` products are visible on the
 * storefront; the dashboard moves products between states with
 * `products:publish` permission.
 */
export const PRODUCT_STATUSES = ["draft", "published", "archived"] as const;

export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** Store currency — prices are stored as plain numbers in this currency. */
export const CURRENCY = {
  code: "BDT",
  symbol: "৳",
  /** Deterministic English grouping (12,345) regardless of server locale. */
  locale: "en-US",
} as const;

/** Storefront listing page size (kept below MAX_LIMIT on purpose). */
export const STOREFRONT_PAGE_SIZE = 12;

/** Cart line quantity bounds — enforced by schema and by the service. */
export const CART_LIMITS = {
  MIN_QTY: 1,
  MAX_QTY: 99,
} as const;

/**
 * Order lifecycle. `pending` is placed-but-unconfirmed; `delivered`,
 * `cancelled` and `returned` are terminal. Allowed transitions live in
 * `src/lib/orders/status.ts` so both the API and the UI share one map.
 */
export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Payment methods accepted at checkout. Only cash-on-delivery exists
 * today; the enum is the extension point for gateway adapters (the
 * standalone gateways are excluded by design — see README).
 */
export const PAYMENT_METHODS = ["cod"] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * Review moderation states. New reviews start `pending`; staff move them
 * to `approved` (counts towards the product rollup) or `rejected`.
 * Legal moves live in `src/lib/reviews/status.ts`.
 */
export const REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;

export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Allowed sort keys for the public review list. */
export const REVIEW_SORT_OPTIONS = ["newest", "highest", "lowest"] as const;

export type ReviewSort = (typeof REVIEW_SORT_OPTIONS)[number];

/**
 * Shipment lifecycle (Phase 7). `booked` → `in_transit` →
 * `out_for_delivery` → `delivered`; `failed` is recoverable back to
 * `in_transit`. Legal moves live in `src/lib/shipments/status.ts` so
 * the API, the dashboard and the tests share one map.
 */
export const SHIPMENT_STATUSES = [
  "booked",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "failed",
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/**
 * Courier providers the adapter registry (`src/lib/couriers`) can book
 * with. `manual` (in-house delivery — no external API) and `http`
 * (the generic REST provider configured through `COURIER_*` env) are
 * the implementations today; the enum is the extension point for
 * more. Fake integrations are excluded by design — `http` reports
 * itself unavailable until real credentials exist rather than
 * pretending to ship.
 */
export const SHIPMENT_COURIERS = ["manual", "http"] as const;

export type ShipmentCourier = (typeof SHIPMENT_COURIERS)[number];

/**
 * Outcome recorded on a raw courier webhook event (Phase 16 — §7).
 * `received` is the claim state while processing runs (and the
 * crash-recovery state a redelivery retries); `processed` means a
 * shipment transition was applied; `ignored` and `failed` carry the
 * reason in the event's `error` field. Legal moves are implicit:
 * received → processed | ignored | failed.
 */
export const WEBHOOK_EVENT_STATUSES = [
  "received",
  "processed",
  "ignored",
  "failed",
] as const;

export type WebhookEventStatus = (typeof WEBHOOK_EVENT_STATUSES)[number];

/**
 * COD settlement lifecycle (Phase 16 — §7): `open` (cash the courier
 * will collect) → `collected` (courier holds it) → `remitted` (staff
 * confirmed the payout), with `void` for cancelled/returned orders.
 * `remitted` and `void` are terminal. Legal moves live in
 * `src/lib/settlements/status.ts`.
 */
export const SETTLEMENT_STATUSES = [
  "open",
  "collected",
  "remitted",
  "void",
] as const;

export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

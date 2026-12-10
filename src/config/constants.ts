/** Application-wide constants shared by the storefront and the dashboard. */

export const APP_NAME = "ShopsZoo";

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

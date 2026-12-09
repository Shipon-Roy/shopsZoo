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

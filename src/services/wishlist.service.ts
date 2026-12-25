import { connectDB } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors/api-error";
import { computeTotals, type Totals } from "@/lib/orders/pricing";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { WishlistItem } from "@/models/WishlistItem";
import { toImageDTO, type ProductImageDTO } from "@/services/products.service";
import { getStoreSettings, toShippingRule } from "@/services/settings.service";

/**
 * Wishlist service (Phase 5).
 *
 * Wishlists belong to signed-in customers only — the routes run
 * `requireAuth()` first, so `userId` is always a real account. Rows are
 * hydrated from the live catalogue on every read: a product that went
 * offline shows up as `available: false` instead of silently vanishing
 * (the customer should learn *why* it can't be moved to the cart).
 */

export interface WishlistItemView {
  id: string;
  product: string;
  name: string;
  slug: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  status: string;
  image: ProductImageDTO | null;
  available: boolean;
  addedAt: Date;
}

export interface WishlistView {
  items: WishlistItemView[];
  totalQty: number;
  /** Totals if every available line were added to the cart. */
  totals: Totals;
}

/** Lists a user's wishlist, hydrated against the current catalogue. */
export async function listWishlist(userId: string): Promise<WishlistView> {
  await connectDB();

  const rows = await WishlistItem.find({ user: userId })
    .sort({ createdAt: -1 })
    .lean();

  if (rows.length === 0) {
    return { items: [], totalQty: 0, totals: computeTotals([]) };
  }

  const productIds = rows.map((row) => row.product.toString());

  const [products, images, settings] = await Promise.all([
    Product.find({ _id: { $in: productIds } })
      .select("name slug price compareAtPrice stock status")
      .lean(),
    ProductImage.find({ product: { $in: productIds } })
      .select("product alt width height")
      .sort({ product: 1, sortOrder: 1 })
      .lean(),
    getStoreSettings(),
  ]);
  const shipping = toShippingRule(settings);

  const byId = new Map(products.map((doc) => [doc._id.toString(), doc]));
  const imageByProduct = new Map<string, ProductImageDTO>();
  for (const image of images) {
    const key = image.product.toString();
    if (!imageByProduct.has(key)) imageByProduct.set(key, toImageDTO(image));
  }

  const items: WishlistItemView[] = [];
  for (const row of rows) {
    const productId = row.product.toString();
    const product = byId.get(productId);
    if (!product) continue; // deleted product — drop the stale row

    items.push({
      id: row._id.toString(),
      product: productId,
      name: product.name,
      slug: product.slug,
      price: product.price,
      compareAtPrice: product.compareAtPrice ?? undefined,
      stock: product.stock,
      status: product.status,
      image: imageByProduct.get(productId) ?? null,
      available: product.status === "published",
      addedAt: row.createdAt,
    });
  }

  return {
    items,
    totalQty: items.length,
    totals: computeTotals(
      items
        .filter((item) => item.available)
        .map((item) => ({ price: item.price, qty: 1 })),
      shipping,
    ),
  };
}

/**
 * Adds a product to the wishlist.
 *
 * Only published products can be saved (a draft can't be bought, so
 * wishlisting it would be a trap). A duplicate answer is `409` — the
 * client toggles state from the response, never from optimistic guesses.
 */
export async function addWishlistItem(userId: string, productId: string): Promise<WishlistView> {
  await connectDB();

  const product = await Product.findById(productId).select("status").lean();
  if (!product) throw new NotFoundError("Product");
  if (product.status !== "published") {
    throw new BadRequestError("This product cannot be added to your wishlist");
  }

  const existing = await WishlistItem.exists({ user: userId, product: productId });
  if (existing) throw new ConflictError("This product is already in your wishlist");

  try {
    await WishlistItem.create({ user: userId, product: productId });
  } catch (error) {
    // Lost a concurrent duplicate race — still a duplicate to the client.
    if (!isDuplicateKeyError(error)) throw error;
    throw new ConflictError("This product is already in your wishlist");
  }

  return listWishlist(userId);
}

/** Removes one wishlist row (404 when it was never there). */
export async function removeWishlistItem(
  userId: string,
  productId: string,
): Promise<WishlistView> {
  await connectDB();

  const result = await WishlistItem.deleteOne({ user: userId, product: productId });
  if (result.deletedCount === 0) {
    throw new NotFoundError("Wishlist item");
  }

  return listWishlist(userId);
}

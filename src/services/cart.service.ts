import { CART_LIMITS, ORDERS_PAUSED_MESSAGE } from "@/config/constants";
import { connectDB } from "@/lib/db";
import { ConflictError, NotFoundError, BadRequestError } from "@/lib/errors/api-error";
import { loadAuthContext, type AuthContext } from "@/lib/auth/guards";
import {
  computeTotals,
  DEFAULT_SHIPPING_RULE,
  type ShippingRule,
  type Totals,
} from "@/lib/orders/pricing";
import { isDuplicateKeyError } from "@/lib/utils/mongo";
import { Cart, type CartItemLine, type CartSchemaType } from "@/models/Cart";
import { Product } from "@/models/Product";
import { ProductImage } from "@/models/ProductImage";
import { toImageDTO, type ProductImageDTO } from "@/services/products.service";
import { getStoreSettings, toShippingRule } from "@/services/settings.service";

/**
 * Shopping cart service (Phase 5).
 *
 * The cart stores product references and quantities only. Every read
 * hydrates live product data, so prices never go stale, a product that
 * went offline is flagged immediately, and totals are always computed
 * here — never accepted from the client.
 *
 * Owners are either a signed-in user (`ownerKind: "user"`) or an
 * anonymous visitor identified by the `sz_guest` cookie. On the first
 * authenticated cart access the guest cart is merged in and deleted
 * (see `resolveCartContext`).
 */

export interface CartOwner {
  kind: "user" | "guest";
  key: string;
}

export interface CartContext {
  /** Null when there is no cart to address (guest without a cookie, no mint). */
  owner: CartOwner | null;
  /** Guest key to persist on the response (minted or existing). */
  guestKey: string | null;
  /** True when this request generated a brand-new guest id. */
  minted: boolean;
  /** True when a guest cart was merged into the signed-in user's cart. */
  merged: boolean;
}

export interface CartLineView {
  /** Cart line id (not the product id) — used by PATCH/DELETE. */
  id: string;
  product: string;
  /** Chosen variant id, or absent for a plain (single-SKU) line. */
  variantId?: string;
  /** Human-readable option label ("Large / Red") for the line row. */
  variantLabel?: string;
  name: string;
  slug: string;
  price: number;
  compareAtPrice?: number;
  qty: number;
  stock: number;
  status: string;
  image: ProductImageDTO | null;
  /** false when the product was deleted or is no longer published. */
  available: boolean;
  /** true when stock cannot cover the requested qty (checkout will 409). */
  stockLimited: boolean;
  /** Largest qty the stepper may offer: `min(stock, MAX_QTY)`. */
  maxQty: number;
  /** Server-computed line amount (0 when the product is gone). */
  lineTotal: number;
}

export interface CartView {
  items: CartLineView[];
  /** Totals over *available* lines only — unavailable items never bill. */
  totals: Totals;
  /** Units in available lines — drives the header badge. */
  totalQty: number;
  hasUnavailable: boolean;
  /** Current shipping rule from /dashboard/settings (drives the free-shipping hint). */
  shipping: ShippingRule;
  /** True while /dashboard/settings has new orders paused. */
  orderingPaused: boolean;
  /** Effective notice shown in cart/checkout when paused ("" when open). */
  orderingPausedMessage: string;
}

const EMPTY_VIEW: CartView = {
  items: [],
  totals: computeTotals([]),
  totalQty: 0,
  hasUnavailable: false,
  shipping: { ...DEFAULT_SHIPPING_RULE },
  orderingPaused: false,
  orderingPausedMessage: "",
};

/* ------------------------------------------------------------------ */
/* Owner resolution                                                     */
/* ------------------------------------------------------------------ */

interface ResolveInput {
  /** Validated guest cookie value, if the request carried one. */
  guestKey: string | null;
  /** Mint a new guest id when the request has none (mutations only). */
  mint: boolean;
}

/**
 * Decides which cart a request addresses.
 *
 * - signed in → the user's cart; any guest cookie is merged in first;
 * - guest with cookie → that guest cart;
 * - guest without cookie → no cart (reads return empty, mutations mint).
 */
export async function resolveCartContext(input: ResolveInput): Promise<CartContext> {
  let user: AuthContext | null = null;
  try {
    user = await loadAuthContext();
  } catch {
    // Blocked account — treat as signed out, exactly like the dashboard.
    user = null;
  }

  if (user) {
    let merged = false;
    if (input.guestKey) {
      merged = await mergeGuestCart(input.guestKey, user.id);
    }
    return {
      owner: { kind: "user", key: user.id },
      guestKey: input.guestKey,
      minted: false,
      merged,
    };
  }

  if (input.guestKey) {
    return {
      owner: { kind: "guest", key: input.guestKey },
      guestKey: input.guestKey,
      minted: false,
      merged: false,
    };
  }

  if (input.mint) {
    const key = crypto.randomUUID();
    return {
      owner: { kind: "guest", key },
      guestKey: key,
      minted: true,
      merged: false,
    };
  }

  return { owner: null, guestKey: null, minted: false, merged: false };
}

/**
 * Moves every guest line into the user's cart (summing quantities, capped
 * at `MAX_QTY`) and deletes the guest document. Returns whether anything
 * was actually merged, so the route knows to clear the cookie.
 */
async function mergeGuestCart(guestKey: string, userKey: string): Promise<boolean> {
  await connectDB();

  const [guestCart, userCart] = await Promise.all([
    Cart.findOne({ ownerKind: "guest", ownerKey: guestKey }).lean(),
    Cart.findOne({ ownerKind: "user", ownerKey: userKey }),
  ]);

  if (!guestCart || guestCart.items.length === 0) {
    if (guestCart) await Cart.deleteOne({ _id: guestCart._id });
    return false;
  }

  if (!userCart) {
    try {
      // Line `_id`s are carried across so ids the client already holds
      // (qty steppers rendered pre-login) keep working after the merge.
      await Cart.create({
        ownerKind: "user",
        ownerKey: userKey,
        items: guestCart.items,
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      // Lost a creation race — fall through to the merge below.
      const fresh = await Cart.findOne({ ownerKind: "user", ownerKey: userKey });
      if (fresh) {
        mergeLines(fresh, guestCart.items);
        await fresh.save();
      } else {
        throw new ConflictError("Could not merge your cart, please try again");
      }
    }
  } else {
    mergeLines(userCart, guestCart.items);
    await userCart.save();
  }

  await Cart.deleteOne({ _id: guestCart._id });
  return true;
}

function mergeLines(userCart: CartSchemaType, guestItems: CartItemLine[]): void {
  for (const guestItem of guestItems) {
    const productId = guestItem.product.toString();
    // Line identity is (product, variant): the same product in two
    // options is two lines, because each has its own price and stock
    // pool. The `?? null` fold treats legacy lines (no `variant` field)
    // and explicit `null` as the same plain line.
    const guestVariant = guestItem.variant ?? null;
    const guestVariantKey = guestVariant ? guestVariant.toString() : null;
    const existing = userCart.items.find((line) => {
      const lineVariant = line.variant ? line.variant.toString() : null;
      return line.product.toString() === productId && lineVariant === guestVariantKey;
    });

    if (existing) {
      existing.qty = Math.min(existing.qty + guestItem.qty, CART_LIMITS.MAX_QTY);
    } else {
      userCart.items.push({
        _id: guestItem._id,
        product: guestItem.product,
        variant: guestVariant,
        qty: Math.min(guestItem.qty, CART_LIMITS.MAX_QTY),
        addedAt: guestItem.addedAt ?? new Date(),
      });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Reads                                                                */
/* ------------------------------------------------------------------ */

function requireOwner(context: CartContext): CartOwner {
  if (!context.owner) {
    // A read against a cart that cannot exist yet — the route turns this
    // into an empty view, so this is only a programming-error guard.
    throw new NotFoundError("Cart");
  }
  return context.owner;
}

/** Hydrated cart for an owner (null owner → empty view). */
export async function getCart(context: CartContext): Promise<CartView> {
  if (!context.owner) return EMPTY_VIEW;

  await connectDB();

  const cart = await Cart.findOne({
    ownerKind: context.owner.kind,
    ownerKey: context.owner.key,
  }).lean();

  if (!cart || cart.items.length === 0) return EMPTY_VIEW;

  return hydrateCart(cart);
}

async function hydrateCart(cart: {
  items: {
    _id: { toString(): string };
    product: { toString(): string };
    variant?: { toString(): string } | null;
    qty: number;
  }[];
}): Promise<CartView> {
  const productIds = cart.items.map((item) => item.product.toString());

  const [products, images, settings] = await Promise.all([
    Product.find({ _id: { $in: productIds } })
      .select("name slug price compareAtPrice stock status variants")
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

  const items: CartLineView[] = [];
  let totalQty = 0;
  let hasUnavailable = false;

  for (const line of cart.items) {
    const productId = line.product.toString();
    const product = byId.get(productId);
    const variantId = line.variant ? line.variant.toString() : undefined;
    const variant = variantId
      ? product?.variants?.find((candidate) => candidate._id.toString() === variantId)
      : undefined;

    // A line is billable only when the product is live *and* the option
    // it points at still exists and is active — a variant the dashboard
    // removed or paused must not sell from a stale cart.
    const available = Boolean(
      product &&
        product.status === "published" &&
        (variantId === undefined || (variant !== undefined && variant.isActive)),
    );

    if (!available) hasUnavailable = true;

    const stock = variant ? variant.stock : (product?.stock ?? 0);
    const stockLimited = available && stock < line.qty;
    const price = variant ? variant.price : (product?.price ?? 0);
    const compareAtPrice = variant
      ? variant.compareAtPrice ?? undefined
      : product?.compareAtPrice ?? undefined;

    if (available) totalQty += line.qty;

    items.push({
      id: line._id.toString(),
      product: productId,
      ...(variantId && variant ? { variantId, variantLabel: variant.label } : {}),
      name: product?.name ?? "Product no longer available",
      slug: product?.slug ?? "",
      price,
      compareAtPrice,
      qty: line.qty,
      stock,
      status: product?.status ?? "deleted",
      image: imageByProduct.get(productId) ?? null,
      available,
      stockLimited,
      maxQty: Math.min(stock, CART_LIMITS.MAX_QTY),
      lineTotal: available ? Math.round(price * line.qty * 100) / 100 : 0,
    });
  }

  const totals = computeTotals(
    items.filter((item) => item.available).map((item) => ({ price: item.price, qty: item.qty })),
    shipping,
  );

  return {
    items,
    totals,
    totalQty,
    hasUnavailable,
    shipping,
    orderingPaused: settings.ordersPaused,
    orderingPausedMessage: settings.ordersPaused
      ? settings.ordersPausedMessage || ORDERS_PAUSED_MESSAGE
      : "",
  };
}

/* ------------------------------------------------------------------ */
/* Mutations                                                            */
/* ------------------------------------------------------------------ */

/**
 * Adds `qty` of a product (creating the cart if needed). An existing
 * line is incremented atomically and clamped to `MAX_QTY`.
 *
 * `variantId` selects one of the product's options (Phase 13); line
 * identity is `(product, variant)`, so adding the same product in a
 * second option starts a second line instead of inflating the first.
 */
export async function addItem(
  context: CartContext,
  productId: string,
  qty: number,
  variantId?: string,
): Promise<CartView> {
  const owner = requireOwner(context);
  await connectDB();

  const product = await Product.findById(productId)
    .select("status variants")
    .lean();
  if (!product) throw new NotFoundError("Product");
  if (product.status !== "published") {
    throw new BadRequestError("This product is not available for purchase");
  }

  if (variantId) {
    const variant = product.variants?.find(
      (candidate) => candidate._id.toString() === variantId,
    );
    if (!variant) {
      throw new BadRequestError("That option is no longer available");
    }
    if (!variant.isActive) {
      throw new BadRequestError("That option is not currently for sale");
    }
  }

  const filter = { ownerKind: owner.kind, ownerKey: owner.key };
  // `?? null` keeps legacy lines (field absent) in the plain-line bucket,
  // so `{ variant: null }` matches both shapes.
  const lineMatch = { product: productId, variant: variantId ?? null };

  // 1) Increment an existing line, atomically. Two conditions over the
  //    same array need `$elemMatch` — separate paths could match two
  //    different elements and increment the wrong line.
  let cart = await Cart.findOneAndUpdate(
    { ...filter, items: { $elemMatch: lineMatch } },
    { $inc: { "items.$.qty": qty } },
    { returnDocument: "after" },
  );

  // 2) Otherwise push a new line — creating the cart document if needed.
  if (!cart) {
    try {
      cart = await Cart.findOneAndUpdate(
        { ...filter, items: { $not: { $elemMatch: lineMatch } } },
        {
          $push: {
            items: { product: productId, variant: variantId ?? null, qty, addedAt: new Date() },
          },
        },
        { returnDocument: "after", upsert: true },
      );
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      // Lost the create race — the cart exists now; retry as an increment.
      cart = await Cart.findOneAndUpdate(
        { ...filter, items: { $elemMatch: lineMatch } },
        { $inc: { "items.$.qty": qty } },
        { returnDocument: "after" },
      );
    }
  }

  if (!cart) {
    throw new ConflictError("Could not update your cart, please try again");
  }

  // 3) Clamp a line that just grew past the per-line cap.
  await Cart.updateOne(
    { ...filter, items: { $elemMatch: { ...lineMatch, qty: { $gt: CART_LIMITS.MAX_QTY } } } },
    { $set: { "items.$.qty": CART_LIMITS.MAX_QTY } },
  );

  return getCart(context);
}

/** Sets an existing line to an exact quantity. */
export async function updateItem(
  context: CartContext,
  lineId: string,
  qty: number,
): Promise<CartView> {
  if (!context.owner) throw new NotFoundError("Cart item");
  const owner = context.owner;
  await connectDB();

  const cart = await Cart.findOneAndUpdate(
    { ownerKind: owner.kind, ownerKey: owner.key, "items._id": lineId },
    { $set: { "items.$.qty": qty } },
    { returnDocument: "after" },
  );

  if (!cart) throw new NotFoundError("Cart item");

  return getCart(context);
}

/** Removes one line. */
export async function removeItem(context: CartContext, lineId: string): Promise<CartView> {
  if (!context.owner) throw new NotFoundError("Cart item");
  const owner = context.owner;
  await connectDB();

  const cart = await Cart.findOneAndUpdate(
    { ownerKind: owner.kind, ownerKey: owner.key, "items._id": lineId },
    { $pull: { items: { _id: lineId } } },
    { returnDocument: "after" },
  );

  if (!cart) throw new NotFoundError("Cart item");

  return getCart(context);
}

/**
 * Empties the cart. Idempotent: a visitor who never added anything
 * gets the same empty view back instead of an error.
 */
export async function clearCart(context: CartContext): Promise<CartView> {
  if (!context.owner) return EMPTY_VIEW;
  const owner = context.owner;
  await connectDB();

  await Cart.updateOne(
    { ownerKind: owner.kind, ownerKey: owner.key },
    { $set: { items: [] } },
  );

  return EMPTY_VIEW;
}

/**
 * Removes a product from every cart — called when a product is deleted
 * or taken offline, so dead lines never linger in a customer's bag.
 * Safe to call when nothing matches.
 */
export async function purgeProductFromCarts(productId: string): Promise<void> {
  await connectDB();
  await Cart.updateMany(
    { "items.product": productId },
    { $pull: { items: { product: productId } } },
  );
}

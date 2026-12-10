import { z } from "zod";

import { CART_LIMITS } from "@/config/constants";
import { objectIdSchema } from "./common";

/**
 * Cart mutation schemas for `/api/cart*`.
 *
 * The cart never accepts money or availability from the client — only a
 * product reference and a quantity. Everything else is hydrated
 * server-side from the Product collection.
 */

export const addToCartSchema = z.object({
  product: objectIdSchema,
  qty: z.coerce
    .number()
    .int("Quantity must be a whole number")
    .min(CART_LIMITS.MIN_QTY, `Quantity must be at least ${CART_LIMITS.MIN_QTY}`)
    .max(CART_LIMITS.MAX_QTY, `Quantity must be at most ${CART_LIMITS.MAX_QTY}`)
    .default(CART_LIMITS.MIN_QTY),
});

export type AddToCartInput = z.infer<typeof addToCartSchema>;

export const updateCartItemSchema = z.object({
  qty: z.coerce
    .number()
    .int("Quantity must be a whole number")
    .min(CART_LIMITS.MIN_QTY, `Quantity must be at least ${CART_LIMITS.MIN_QTY}`)
    .max(CART_LIMITS.MAX_QTY, `Quantity must be at most ${CART_LIMITS.MAX_QTY}`),
});

export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;

/** `POST /api/wishlist` body — a product reference and nothing else. */
export const addWishlistSchema = z.object({
  product: objectIdSchema,
});

export type AddWishlistInput = z.infer<typeof addWishlistSchema>;

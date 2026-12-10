import type { NextRequest, NextResponse } from "next/server";

/**
 * Guest-cart cookie plumbing.
 *
 * Anonymous visitors get a random UUID stored in an httpOnly cookie; the
 * value is only ever used as a `carts.ownerKey` lookup — it grants no
 * privileges and is useless without the matching cart document. Cookies
 * are written from Route Handlers (server components cannot set them).
 */

export const GUEST_COOKIE = "sz_guest";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 365, // 1 year
  secure: process.env.NODE_ENV === "production",
};

/** Returns the guest id from a raw cookie value, or null if absent/junk. */
export function parseGuestCookie(raw: string | undefined): string | null {
  if (!raw || !UUID_RE.test(raw)) return null;
  return raw.toLowerCase();
}

/** Reads (and validates) the guest cookie from a request. */
export function readGuestCookie(req: NextRequest): string | null {
  return parseGuestCookie(req.cookies.get(GUEST_COOKIE)?.value);
}

/** Writes the guest cookie onto a response. */
export function writeGuestCookie(res: NextResponse, guestKey: string): void {
  res.cookies.set(GUEST_COOKIE, guestKey, COOKIE_OPTIONS);
}

/**
 * Removes the guest cookie — used after a guest cart has been merged
 * into a signed-in user's cart, so the stale id stops being sent.
 */
export function clearGuestCookie(res: NextResponse): void {
  res.cookies.set(GUEST_COOKIE, "", { ...COOKIE_OPTIONS, maxAge: 0 });
}

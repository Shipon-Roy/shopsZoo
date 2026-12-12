import { connection } from "next/server";
import { getServerSession } from "next-auth";

import { authOptions } from "./auth-options";
import type { SessionUser } from "./types";

/**
 * Returns the signed-in user from the session cookie, or `null`.
 *
 * Lightweight: no database access. Use `loadAuthContext()` from the guards
 * when permissions or blocked status must be verified server-side.
 *
 * The `connection()` guard defers this to a real request: next-auth's
 * handler mints a CSRF token with `randomBytes`, and sync crypto must not
 * run while prerendering a static shell (Cache Components). During a
 * prerender the call stalls here — the Suspense fallback streams instead;
 * outside a Next.js render (vitest) it throws and we simply proceed.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    await connection();
  } catch {
    // Not inside a Next.js render — nothing to defer to.
  }

  const session = await getServerSession(authOptions);
  const user = session?.user;

  if (!user?.id) return null;

  return {
    id: user.id,
    email: user.email ?? "",
    name: user.name ?? "",
    role: user.role,
    isBlocked: false,
  };
}

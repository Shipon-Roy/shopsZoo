import { getServerSession } from "next-auth";

import { authOptions } from "./auth-options";
import type { SessionUser } from "./types";

/**
 * Returns the signed-in user from the session cookie, or `null`.
 *
 * Lightweight: no database access. Use `loadAuthContext()` from the guards
 * when permissions or blocked status must be verified server-side.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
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

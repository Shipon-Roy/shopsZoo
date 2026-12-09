/**
 * Authentication types — skeleton for Phase 2.
 *
 * The actual Auth.js (next-auth v4) configuration, credentials provider and
 * session callbacks are implemented in Phase 2. Only the shared contracts are
 * defined here so components and services can be typed from day one.
 */

export const USER_ROLES = {
  SUPER_ADMIN: "super_admin",
  MODERATOR: "moderator",
  CUSTOMER: "customer",
} as const;

export type UserRole = (typeof USER_ROLES)[keyof typeof USER_ROLES];

/** Shape attached to `session.user` after the Auth.js session callback runs. */
export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isBlocked: boolean;
}

/** Claims persisted in the JWT (Auth.js default session strategy for App Router). */
export interface JwtUser {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  isBlocked: boolean;
}

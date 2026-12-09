import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";

import { getEnv } from "@/config/env";
import { loginSchema } from "@/lib/validations/auth.schema";
import { authenticate } from "@/services/auth.service";

/**
 * Auth.js (next-auth v4) configuration.
 *
 * Strategy: JWT sessions with a credentials provider (email + password).
 * No database adapter is used — accounts live in our own `users` collection
 * and passwords are bcrypt-hashed by `auth.service`.
 *
 * The JWT only carries the user id and role; permissions and blocked status
 * are re-read from the database by the guards on every protected request, so
 * permission changes made by the Super Admin take effect immediately.
 */
export const authOptions: NextAuthOptions = {
  secret: getEnv().NEXTAUTH_SECRET,
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 7, // 7 days
  },
  pages: {
    signIn: "/login",
    error: "/login",
  },
  providers: [
    CredentialsProvider({
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const user = await authenticate(parsed.data.email, parsed.data.password);
        if (!user) return null;

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          permissions: user.permissions,
          isBlocked: user.isBlocked,
        };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      // Runs on sign-in (user is present) and on every session read.
      if (user) {
        token.id = user.id;
        token.role = user.role;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = (token.id as string) ?? token.sub ?? "";
        session.user.role = token.role ?? "customer";
      }
      return session;
    },
  },
};

import type { Metadata } from "next";

import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your ShopsZoo account",
};

/**
 * Sign-in page. Stays fully static: the `?next=` return target is read
 * from the URL inside the form at submit time (validated by
 * `sanitizeNextPath`), so no request-time data touches the shell.
 */
export default function LoginPage() {
  return <LoginForm />;
}

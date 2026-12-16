import { z } from "zod";

/**
 * Central environment validation.
 *
 * Fail fast at boot instead of failing mysteriously at request time.
 * All secrets live in `.env.local` (git-ignored); `.env.example` documents
 * the required keys without real values.
 */

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),

    // Database
    MONGODB_URI: z
      .string()
      .min(1, "MONGODB_URI is required")
      .refine(
        (value) => value.startsWith("mongodb://") || value.startsWith("mongodb+srv://"),
        "MONGODB_URI must be a mongodb:// or mongodb+srv:// connection string",
      ),

    // Auth.js / NextAuth v4
    NEXTAUTH_SECRET: z.string().min(1, "NEXTAUTH_SECRET is required"),
    // Treat an empty string as "not set" so a blank .env key doesn't fail.
    NEXTAUTH_URL: z.preprocess(
      (value) => (value === "" || value === undefined ? undefined : value),
      z.string().url("NEXTAUTH_URL must be a valid URL").optional(),
    ),

    // Courier provider credentials (Phase 16 — §7). Optional by design:
    // the `http` adapter reports `isAvailable() === false` without them
    // instead of failing the boot — an unconfigured courier must never
    // take the whole app down. Empty strings count as "not set".
    COURIER_API_URL: z.preprocess(
      (value) => (value === "" || value === undefined ? undefined : value),
      z.string().url("COURIER_API_URL must be a valid URL").optional(),
    ),
    COURIER_API_KEY: z.preprocess(
      (value) => (value === "" || value === undefined ? undefined : value),
      z.string().min(1).optional(),
    ),
    COURIER_API_SECRET: z.preprocess(
      (value) => (value === "" || value === undefined ? undefined : value),
      z.string().min(1).optional(),
    ),
    COURIER_WEBHOOK_SECRET: z.preprocess(
      (value) => (value === "" || value === undefined ? undefined : value),
      z.string().min(1).optional(),
    ),
    /** Optional tracking-page template, e.g. `https://track.example/{trackingNumber}`. */
    COURIER_TRACKING_URL: z.preprocess(
      (value) => (value === "" || value === undefined ? undefined : value),
      z.string().optional(),
    ),
    /** Provider preselected in the booking form (must still be registered + available). */
    COURIER_PROVIDER: z.preprocess(
      (value) => (value === "" || value === undefined ? undefined : value),
      z.string().min(1).optional(),
    ),
  })
  .superRefine((env, ctx) => {
    // In production every secret must be explicitly set and non-default.
    if (env.NODE_ENV === "production") {
      if (env.NEXTAUTH_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["NEXTAUTH_SECRET"],
          message: "NEXTAUTH_SECRET must be at least 32 characters in production",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");

    // Throw with a readable message; swallowed by route error handler if the
    // failure happens inside a request, but visible at startup in logs.
    throw new Error(
      `Invalid environment configuration:\n${issues}\n\n` +
        `Copy .env.example to .env.local and fill in the required values.`,
    );
  }

  return Object.freeze(parsed.data);
}

let cachedEnv: Env | null = null;

/**
 * Returns the validated environment, cached across hot reloads.
 * Accessing properties is safe from both server components and route handlers.
 */
export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;
  cachedEnv = loadEnv();
  return cachedEnv;
}

/**
 * Non-throwing accessor for contexts where a missing config should degrade
 * gracefully (e.g. the health endpoint reporting `db: "unconfigured"`).
 */
export function tryGetEnv(): { env: Env | null; error: string | null } {
  try {
    return { env: getEnv(), error: null };
  } catch (err) {
    return { env: null, error: err instanceof Error ? err.message : "Unknown env error" };
  }
}

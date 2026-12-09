import axios from "axios";

/**
 * Shared Axios instance for client-side API calls.
 *
 * Route Handlers always answer with the standard envelope, so the error
 * interceptor surfaces `error.message` from the server instead of the raw
 * Axios error. Server-side code should call services directly instead.
 */
export const api = axios.create({
  baseURL: "/api",
  headers: { "Content-Type": "application/json" },
  timeout: 20_000,
});

interface ErrorEnvelope {
  error?: { code?: string; message?: string; details?: unknown };
}

/** Extracts a human-readable message from a failed API call. */
export function getApiErrorMessage(error: unknown, fallback = "Something went wrong"): string {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as ErrorEnvelope | undefined;
    if (body?.error?.message) return body.error.message;

    if (error.code === "ERR_NETWORK" || error.message === "Network Error") {
      return "Network error — check your connection and try again.";
    }
    if (error.code === "ECONNABORTED") {
      return "The request timed out — please try again.";
    }
  }

  if (error instanceof Error && error.message) return error.message;

  return fallback;
}

/** Extracts per-field validation details, keyed by form field name. */
export function getApiFieldErrors(error: unknown): Record<string, string> {
  if (!axios.isAxiosError(error)) return {};

  const body = error.response?.data as ErrorEnvelope | undefined;
  const details = body?.error?.details;

  if (!Array.isArray(details)) return {};

  const fieldErrors: Record<string, string> = {};
  for (const issue of details) {
    if (issue && typeof issue === "object" && "path" in issue && "message" in issue) {
      const path = String(issue.path);
      const message = String(issue.message);
      if (!fieldErrors[path]) fieldErrors[path] = message;
    }
  }

  return fieldErrors;
}

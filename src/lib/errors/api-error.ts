import { ZodError } from "zod";

import { API_ERROR_CODES, type ApiErrorCode } from "@/types/api";

/**
 * Application error with an HTTP status and a stable machine-readable code.
 * Thrown from services and handled centrally by `handleApiError`.
 */
export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: ApiErrorCode | string;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    code: ApiErrorCode | string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class BadRequestError extends ApiError {
  constructor(message = "Bad request", details?: unknown) {
    super(400, API_ERROR_CODES.VALIDATION_ERROR, message, details);
    this.name = "BadRequestError";
  }
}

export class UnauthorizedError extends ApiError {
  constructor(message = "Authentication required") {
    super(401, API_ERROR_CODES.UNAUTHORIZED, message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends ApiError {
  constructor(message = "You do not have permission to perform this action") {
    super(403, API_ERROR_CODES.FORBIDDEN, message);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends ApiError {
  constructor(resource = "Resource") {
    super(404, API_ERROR_CODES.NOT_FOUND, `${resource} not found`);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends ApiError {
  constructor(message = "Conflicting request", details?: unknown) {
    super(409, API_ERROR_CODES.CONFLICT, message, details);
    this.name = "ConflictError";
  }
}

export class InternalError extends ApiError {
  constructor(message = "Internal server error") {
    super(500, API_ERROR_CODES.INTERNAL_ERROR, message);
    this.name = "InternalError";
  }
}

interface NormalizedError {
  status: number;
  body: { code: string; message: string; details?: unknown };
  /** Whether the original error message is safe to show to the client. */
  expected: boolean;
}

/**
 * Maps any thrown value to a client-safe error payload.
 *
 * - `ApiError` and `ZodError` are "expected": their messages are written for
 *   end users and are returned as-is.
 * - Everything else is treated as unexpected: the real message is logged
 *   server-side and a generic message is returned so internals never leak.
 */
export function normalizeError(err: unknown): NormalizedError {
  if (err instanceof ApiError) {
    return {
      status: err.statusCode,
      body: { code: err.code, message: err.message, details: err.details },
      expected: true,
    };
  }

  if (err instanceof ZodError) {
    return {
      status: 400,
      body: {
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Validation failed",
        details: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      expected: true,
    };
  }

  // `req.json()` on a malformed body — a client mistake, not a server bug.
  if (err instanceof SyntaxError && /json/i.test(err.message)) {
    return {
      status: 400,
      body: {
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Request body is not valid JSON",
      },
      expected: true,
    };
  }

  if (err instanceof Error && err.name === "DatabaseUnavailableError") {
    return {
      status: 503,
      body: {
        code: API_ERROR_CODES.DATABASE_UNAVAILABLE,
        message: "Service temporarily unavailable, please try again shortly.",
      },
      expected: true,
    };
  }

  return {
    status: 500,
    body: {
      code: API_ERROR_CODES.INTERNAL_ERROR,
      message: "Internal server error",
    },
    expected: false,
  };
}

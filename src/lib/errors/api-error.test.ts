import { describe, expect, it } from "vitest";
import { ZodError, z } from "zod";

import { API_ERROR_CODES } from "@/types/api";
import {
  ApiError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  InternalError,
  NotFoundError,
  UnauthorizedError,
  normalizeError,
} from "./api-error";

describe("ApiError subclasses", () => {
  it("maps each error class to the correct HTTP status and code", () => {
    expect(new BadRequestError().statusCode).toBe(400);
    expect(new UnauthorizedError().statusCode).toBe(401);
    expect(new ForbiddenError().statusCode).toBe(403);
    expect(new NotFoundError().statusCode).toBe(404);
    expect(new ConflictError().statusCode).toBe(409);
    expect(new InternalError().statusCode).toBe(500);

    expect(new ForbiddenError()).toMatchObject({ code: API_ERROR_CODES.FORBIDDEN });
    expect(new NotFoundError("Product").message).toBe("Product not found");
  });
});

describe("normalizeError", () => {
  it("passes ApiError through with its status and message", () => {
    const err = new ApiError(418, "TEAPOT", "I'm a teapot");
    const result = normalizeError(err);

    expect(result.status).toBe(418);
    expect(result.body).toEqual({ code: "TEAPOT", message: "I'm a teapot", details: undefined });
    expect(result.expected).toBe(true);
  });

  it("converts ZodError into a 400 validation payload with field details", () => {
    const schema = z.object({ email: z.string().email() });
    const err = schema.safeParse({ email: "nope" }).error as ZodError;

    const result = normalizeError(err);

    expect(result.status).toBe(400);
    expect(result.body.code).toBe(API_ERROR_CODES.VALIDATION_ERROR);
    expect(result.body.details).toEqual([
      { path: "email", message: expect.any(String) },
    ]);
    expect(result.expected).toBe(true);
  });

  it("returns 503 for database unavailability without leaking internals", () => {
    const err = new Error("connect ECONNREFUSED 127.0.0.1:27017");
    err.name = "DatabaseUnavailableError";

    const result = normalizeError(err);

    expect(result.status).toBe(503);
    expect(result.body.code).toBe(API_ERROR_CODES.DATABASE_UNAVAILABLE);
    expect(JSON.stringify(result.body)).not.toContain("ECONNREFUSED");
  });

  it("never leaks unexpected error messages", () => {
    const secretish = new Error("MongoServerError: auth failed for root@cluster0");
    const result = normalizeError(secretish);

    expect(result.status).toBe(500);
    expect(result.expected).toBe(false);
    expect(result.body.message).toBe("Internal server error");
    expect(JSON.stringify(result.body)).not.toContain("cluster0");
  });

  it("handles non-Error thrown values", () => {
    const result = normalizeError("boom");
    expect(result.status).toBe(500);
    expect(result.expected).toBe(false);
  });
});

import { NextResponse } from "next/server";

import type { ApiErrorBody, ApiFailureResponse, ApiSuccessResponse, PaginationMeta } from "@/types/api";

/**
 * Consistent API response builders.
 *
 * Every route handler returns one of these shapes so clients never have to
 * guess whether a field is `data`, `result`, or at the top level.
 */

type ResponseInit = globalThis.ResponseInit;

export function ok<T>(data: T, init?: ResponseInit): NextResponse<ApiSuccessResponse<T>> {
  return NextResponse.json({ success: true, data }, { status: 200, ...init });
}

export function created<T>(data: T, init?: ResponseInit): NextResponse<ApiSuccessResponse<T>> {
  return NextResponse.json({ success: true, data }, { status: 201, ...init });
}

export function okWithMeta<T>(
  data: T,
  meta: PaginationMeta,
  init?: ResponseInit,
): NextResponse<ApiSuccessResponse<T>> {
  return NextResponse.json({ success: true, data, meta }, { status: 200, ...init });
}

export function fail(
  status: number,
  error: ApiErrorBody,
  init?: ResponseInit,
): NextResponse<ApiFailureResponse> {
  return NextResponse.json({ success: false, error }, { status, ...init });
}

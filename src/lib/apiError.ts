import { NextResponse } from 'next/server';

export type ApiErrorCode =
  | 'INVALID_REQUEST'
  | 'FRIENDS_LIST_PRIVATE'
  | 'FRIENDS_DATA_UNAVAILABLE'
  | 'NOT_FOUND'
  | 'UPSTREAM_ERROR'
  | 'RATE_LIMITED'
  | 'METHOD_NOT_ALLOWED'
  | 'TIMEOUT'
  | 'INTERNAL_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'VALVE_STATUS_NO_IDS'
  | 'FACEIT_MATCH_NOT_FOUND';

export function errorResponse(
  message: string,
  status: number,
  code?: ApiErrorCode,
) {
  return NextResponse.json({ error: { message, code } }, { status });
}

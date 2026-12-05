import { API_ERROR_CODES, type ApiErrorCode } from '@stocky/shared';

/**
 * Stable API error. Every response carries `code` and the per-request
 * `request_id` (I13, F9). Status is derived from the closed code list.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ApiErrorCode, message?: string, details?: unknown) {
    super(message ?? code);
    this.name = 'ApiError';
    this.code = code;
    this.status = API_ERROR_CODES[code];
    this.details = details;
  }
}

export function apiError(code: ApiErrorCode, message?: string, details?: unknown): ApiError {
  return new ApiError(code, message, details);
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

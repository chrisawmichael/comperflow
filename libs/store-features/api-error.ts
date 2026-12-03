import type { ApiErrorBody } from '@comperflow/shared-models';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function nestedError(error: unknown): Record<string, unknown> | null {
  if (!isRecord(error) || !isRecord(error['error'])) {
    return null;
  }
  const nested = error['error']['error'];
  return isRecord(nested) ? nested : null;
}

/** Reads the API's `{ error: { code, message } }` body off an HTTP failure, or null when it is not present. */
export function readApiError(error: unknown): ApiErrorBody['error'] | null {
  const nested = nestedError(error);
  if (nested === null || !isNonEmptyString(nested['code']) || !isNonEmptyString(nested['message'])) {
    return null;
  }
  return { code: nested['code'], message: nested['message'] };
}

/** Extracts the API's JSON error message before falling back to the HTTP failure text. */
export function apiErrorMessage(error: unknown): string {
  const apiMessage = nestedError(error)?.['message'];
  if (isNonEmptyString(apiMessage)) {
    return apiMessage;
  }
  if (isRecord(error) && isNonEmptyString(error['message'])) {
    return error['message'];
  }
  return 'The request failed. Check the API and database logs.';
}

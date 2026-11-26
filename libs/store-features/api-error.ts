/** Extracts the API's JSON error message before falling back to the HTTP failure text. */
export function apiErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const body = (error as { error?: unknown }).error;
    if (typeof body === 'object' && body !== null) {
      const nested = (body as { error?: unknown }).error;
      if (typeof nested === 'object' && nested !== null) {
        const message = (nested as { message?: unknown }).message;
        if (typeof message === 'string' && message) {
          return message;
        }
      }
    }
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) {
      return message;
    }
  }
  return 'The request failed. Check the API and database logs.';
}

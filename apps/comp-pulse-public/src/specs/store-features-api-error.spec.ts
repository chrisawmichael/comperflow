// Spec for libs/store-features/api-error.ts. Libs have no test target; specs for them run under test:public.
import { describe, expect, it } from 'vitest';
import { apiErrorMessage } from '@comp-pulse/store-features';

describe('apiErrorMessage', () => {
  it('prefers the nested API error message', () => {
    expect(apiErrorMessage({ error: { error: { message: 'An end date is required' } } })).toBe(
      'An end date is required',
    );
  });

  it('falls back to the transport message and then a generic message', () => {
    expect(apiErrorMessage({ message: 'Http failure response' })).toBe('Http failure response');
    expect(apiErrorMessage(null)).toMatch(/request failed/i);
  });
});


// Spec for libs/store-features/api-error.ts. Libs have no test target; specs for them run under test:public.
import { describe, expect, it } from 'vitest';
import { apiErrorMessage, readApiError } from '@comperflow/store-features';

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

describe('readApiError', () => {
  it('returns the code and message of a valid envelope', () => {
    expect(readApiError({ error: { error: { code: 'conflict', message: 'No' } } })).toEqual({
      code: 'conflict',
      message: 'No',
    });
  });
  it('returns null when parts are missing or have the wrong type', () => {
    expect(readApiError({ error: { error: { message: 'No' } } })).toBeNull();
    expect(readApiError({ error: { error: { code: 'x' } } })).toBeNull();
    expect(readApiError({ error: { error: { code: 1, message: 2 } } })).toBeNull();
    expect(readApiError({ error: { error: { code: '', message: 'No' } } })).toBeNull();
    expect(readApiError({ error: {} })).toBeNull();
  });
  it('returns null for non-objects', () => {
    expect(readApiError(null)).toBeNull();
    expect(readApiError('boom')).toBeNull();
    expect(readApiError({ error: 'text' })).toBeNull();
  });
});

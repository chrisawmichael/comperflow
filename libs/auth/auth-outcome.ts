import type { AuthClientError } from './auth-client';

/** Same minimum as `minimum_password_length` in supabase/config.toml. */
export const MIN_PASSWORD_LENGTH = 8;

/** Result of a sign-in, sign-up or reset action, shaped for the pages to render. */
export type AuthOutcome =
  | { readonly status: 'ok' }
  /** A message was emailed and the user must open it. */
  | { readonly status: 'check-email'; readonly message: string }
  /** `canResend` is true when the user can ask for the confirmation email again. */
  | { readonly status: 'error'; readonly message: string; readonly canResend?: boolean };

export const UNAVAILABLE: AuthOutcome = {
  status: 'error',
  message: 'Sign-in is unavailable right now. Check that the API is running, then reload.',
};

/** Turns a failed password sign-in into text the login page can show. */
export function signInError(error: AuthClientError): AuthOutcome {
  if (error.code === 'email_not_confirmed' || /email not confirmed/i.test(error.message)) {
    return {
      status: 'error',
      message: 'Confirm your email address first. Open the link we sent, or send it again.',
      canResend: true,
    };
  }
  if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message)) {
    return { status: 'error', message: 'Incorrect email or password.' };
  }
  return { status: 'error', message: error.message };
}

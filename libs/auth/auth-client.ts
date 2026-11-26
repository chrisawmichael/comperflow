import { InjectionToken } from '@angular/core';
import type { AuthConfigResponse } from '@comp-pulse/shared-models';

/** The parts of a Supabase session the app needs. */
export interface AuthSessionInfo {
  readonly accessToken: string;
  readonly userId: string;
}

export type AuthEvent =
  | 'INITIAL_SESSION'
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED'
  | 'PASSWORD_RECOVERY'
  | 'MFA_CHALLENGE_VERIFIED';

export interface AuthClientError {
  readonly message: string;
  readonly code?: string;
}

export interface AuthClientResult {
  readonly error: AuthClientError | null;
}

export interface SignUpClientResult extends AuthClientResult {
  /** True when the project signed the user in straight away (email confirmation switched off). */
  readonly hasSession: boolean;
}

/** The slice of the Supabase auth client that the app uses. Specs replace it with a fake. */
export interface AuthClient {
  signUp(email: string, password: string, redirectTo: string): Promise<SignUpClientResult>;
  signInWithPassword(email: string, password: string): Promise<AuthClientResult>;
  signInWithOAuth(provider: AuthProviderId, redirectTo: string): Promise<AuthClientResult>;
  resendConfirmation(email: string, redirectTo: string): Promise<AuthClientResult>;
  resetPasswordForEmail(email: string, redirectTo: string): Promise<AuthClientResult>;
  updatePassword(password: string): Promise<AuthClientResult>;
  signOut(): Promise<AuthClientResult>;
  getSession(): Promise<AuthSessionInfo | null>;
  /** Returns an unsubscribe function. */
  onAuthStateChange(listener: (event: AuthEvent, session: AuthSessionInfo | null) => void): () => void;
}

export type AuthClientFactory = (config: AuthConfigResponse) => Promise<AuthClient>;

/** Identity providers offered on the login page. Each must also be enabled in supabase/config.toml. */
export type AuthProviderId = 'google' | 'facebook';

export interface AuthProviderOption {
  readonly id: AuthProviderId;
  readonly label: string;
}

/** Adding Facebook later is one entry here plus `[auth.external.facebook]` in config.toml. */
export const AUTH_PROVIDERS: readonly AuthProviderOption[] = [{ id: 'google', label: 'Continue with Google' }];

function toSession(session: { access_token: string; user: { id: string } } | null): AuthSessionInfo | null {
  return session ? { accessToken: session.access_token, userId: session.user.id } : null;
}

function toError(error: { message: string; code?: string } | null): AuthClientError | null {
  return error ? { message: error.message, code: error.code } : null;
}

/** Builds the real client. The library is imported on demand so it stays out of the initial bundle. */
export const createSupabaseAuthClient: AuthClientFactory = async (config) => {
  const { createClient } = await import('@supabase/supabase-js');
  const { auth } = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
  });
  return {
    async signUp(email, password, redirectTo) {
      const { data, error } = await auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } });
      return { error: toError(error), hasSession: !!data.session };
    },
    async signInWithPassword(email, password) {
      const { error } = await auth.signInWithPassword({ email, password });
      return { error: toError(error) };
    },
    async signInWithOAuth(provider, redirectTo) {
      const { error } = await auth.signInWithOAuth({ provider, options: { redirectTo } });
      return { error: toError(error) };
    },
    async resendConfirmation(email, redirectTo) {
      const { error } = await auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirectTo } });
      return { error: toError(error) };
    },
    async resetPasswordForEmail(email, redirectTo) {
      const { error } = await auth.resetPasswordForEmail(email, { redirectTo });
      return { error: toError(error) };
    },
    async updatePassword(password) {
      const { error } = await auth.updateUser({ password });
      return { error: toError(error) };
    },
    async signOut() {
      const { error } = await auth.signOut();
      return { error: toError(error) };
    },
    async getSession() {
      const { data } = await auth.getSession();
      return toSession(data.session);
    },
    onAuthStateChange(listener) {
      const { data } = auth.onAuthStateChange((event, session) => listener(event, toSession(session)));
      return () => data.subscription.unsubscribe();
    },
  };
};

export const AUTH_CLIENT = new InjectionToken<AuthClientFactory>('AUTH_CLIENT', {
  providedIn: 'root',
  factory: () => createSupabaseAuthClient,
});

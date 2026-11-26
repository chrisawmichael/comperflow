import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { AuthConfigResponse, DeleteAccountResponse, MeResponse, MyDataExport } from '@comp-pulse/shared-models';
import { firstValueFrom } from 'rxjs';
import { AUTH_CLIENT, type AuthClient, type AuthEvent, type AuthProviderId, type AuthSessionInfo } from './auth-client';
import { AuthSessionStore } from './auth-session';

/** Same minimum as `minimum_password_length` in supabase/config.toml. */
export const MIN_PASSWORD_LENGTH = 8;

const RETURN_URL_KEY = 'cp-auth-return-url';
const UNAVAILABLE_MESSAGE = 'Sign-in is unavailable right now. Check that the API is running, then reload.';

/** Result of a sign-in, sign-up or reset action, shaped for the pages to render. */
export interface AuthOutcome {
  readonly ok: boolean;
  readonly message?: string;
  /** True when a message was emailed and the user must open it. */
  readonly checkEmail?: boolean;
  /** True when the user can ask for the confirmation email again. */
  readonly canResend?: boolean;
}

/** Accepts same-site paths only, so a crafted returnUrl cannot send the user to another site. */
export function safeReturnUrl(value: string | null | undefined): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : '/';
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly session = inject(AuthSessionStore);
  private readonly createClient = inject(AUTH_CLIENT);
  private client: AuthClient | null = null;
  private initialising: Promise<void> | null = null;
  private profileRequest: Promise<void> | null = null;

  /** True once start-up finished, whether or not sign-in is available. */
  readonly ready = signal(false);
  /** True when the API config or the auth client could not be loaded. The app stays usable anonymously. */
  readonly unavailable = signal(false);
  readonly profile = signal<MeResponse | null>(null);
  /** True after a password-recovery link was opened. */
  readonly recovery = signal(false);
  readonly userId = this.session.userId;
  readonly isAuthenticated = computed(() => this.session.userId() !== null);
  readonly isAdmin = computed(() => this.profile()?.isAdmin === true);
  readonly email = computed(() => this.profile()?.email ?? null);

  /** Starts the auth client once. Never throws. */
  init(): Promise<void> {
    this.initialising ??= this.start();
    return this.initialising;
  }

  /** Resolves when start-up and the profile lookup for any restored session are done. Never rejects. */
  async whenReady(): Promise<void> {
    await this.init();
    await this.profileRequest;
  }

  private async start(): Promise<void> {
    try {
      const config = await firstValueFrom(this.http.get<AuthConfigResponse>('/api/config'));
      this.client = await this.createClient(config);
      this.client.onAuthStateChange((event, session) => this.onStateChange(event, session));
      this.applySession(await this.client.getSession());
      await this.profileRequest;
    } catch {
      this.client = null;
      this.unavailable.set(true);
    } finally {
      this.ready.set(true);
    }
  }

  private onStateChange(event: AuthEvent, session: AuthSessionInfo | null): void {
    this.applySession(session);
    if (event === 'PASSWORD_RECOVERY') {
      this.recovery.set(true);
      void this.router.navigateByUrl('/auth/reset-password');
    }
  }

  private applySession(session: AuthSessionInfo | null): void {
    if (!session) {
      this.session.accessToken.set(null);
      this.session.userId.set(null);
      this.profile.set(null);
      this.profileRequest = null;
      return;
    }
    const sameUser = this.session.userId() === session.userId;
    this.session.accessToken.set(session.accessToken);
    this.session.userId.set(session.userId);
    if (!sameUser || (!this.profile() && !this.profileRequest)) {
      this.profile.set(null);
      this.profileRequest = this.loadProfile();
    }
  }

  private async loadProfile(): Promise<void> {
    try {
      this.profile.set(await firstValueFrom(this.http.get<MeResponse>('/api/me')));
    } catch {
      this.profile.set(null);
    }
  }

  private async refreshSession(): Promise<void> {
    if (this.client) {
      this.applySession(await this.client.getSession());
      await this.profileRequest;
    }
  }

  private redirectUrl(): string {
    return `${globalThis.location.origin}/auth/callback`;
  }

  rememberReturnUrl(url: string): void {
    try {
      globalThis.sessionStorage?.setItem(RETURN_URL_KEY, safeReturnUrl(url));
    } catch {
      // Storage can be blocked. The user then lands on the home page after signing in.
    }
  }

  takeReturnUrl(): string {
    try {
      const stored = globalThis.sessionStorage?.getItem(RETURN_URL_KEY);
      globalThis.sessionStorage?.removeItem(RETURN_URL_KEY);
      return safeReturnUrl(stored);
    } catch {
      return '/';
    }
  }

  async signUp(email: string, password: string): Promise<AuthOutcome> {
    if (!this.client) {
      return { ok: false, message: UNAVAILABLE_MESSAGE };
    }
    const result = await this.client.signUp(email, password, this.redirectUrl());
    if (result.error) {
      return { ok: false, message: result.error.message };
    }
    if (result.hasSession) {
      await this.refreshSession();
      return { ok: true };
    }
    // New and already-registered addresses get the same answer, so the form cannot be used to probe accounts.
    return { ok: true, checkEmail: true };
  }

  async signIn(email: string, password: string): Promise<AuthOutcome> {
    if (!this.client) {
      return { ok: false, message: UNAVAILABLE_MESSAGE };
    }
    const { error } = await this.client.signInWithPassword(email, password);
    if (error) {
      if (error.code === 'email_not_confirmed' || /email not confirmed/i.test(error.message)) {
        return {
          ok: false,
          message: 'Confirm your email address first. Open the link we sent, or send it again.',
          canResend: true,
        };
      }
      if (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message)) {
        return { ok: false, message: 'Incorrect email or password.' };
      }
      return { ok: false, message: error.message };
    }
    await this.refreshSession();
    return { ok: true };
  }

  async signInWithProvider(provider: AuthProviderId): Promise<AuthOutcome> {
    if (!this.client) {
      return { ok: false, message: UNAVAILABLE_MESSAGE };
    }
    const { error } = await this.client.signInWithOAuth(provider, this.redirectUrl());
    return error ? { ok: false, message: error.message } : { ok: true };
  }

  async resendConfirmation(email: string): Promise<AuthOutcome> {
    if (!this.client) {
      return { ok: false, message: UNAVAILABLE_MESSAGE };
    }
    const { error } = await this.client.resendConfirmation(email, this.redirectUrl());
    return error ? { ok: false, message: error.message } : { ok: true, checkEmail: true };
  }

  async requestPasswordReset(email: string): Promise<AuthOutcome> {
    if (!this.client) {
      return { ok: false, message: UNAVAILABLE_MESSAGE };
    }
    const { error } = await this.client.resetPasswordForEmail(email, this.redirectUrl());
    return error ? { ok: false, message: error.message } : { ok: true, checkEmail: true };
  }

  async updatePassword(password: string): Promise<AuthOutcome> {
    if (!this.client) {
      return { ok: false, message: UNAVAILABLE_MESSAGE };
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      return { ok: false, message: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
    }
    const { error } = await this.client.updatePassword(password);
    if (error) {
      return { ok: false, message: error.message };
    }
    this.recovery.set(false);
    return { ok: true };
  }

  async signOut(): Promise<void> {
    try {
      await this.client?.signOut();
    } finally {
      this.applySession(null);
    }
  }

  /** Fetches the signed-in user's personal data. The caller decides how to save it. */
  async exportData(): Promise<
    { readonly ok: true; readonly data: MyDataExport; readonly filename: string } | { readonly ok: false; readonly message: string }
  > {
    try {
      const data = await firstValueFrom(this.http.get<MyDataExport>('/api/me/export'));
      return { ok: true, data, filename: `comp-pulse-data-${data.exportedAt.slice(0, 10)}.json` };
    } catch (error) {
      return { ok: false, message: accountErrorMessage(error, 'Could not download your data. Try again later.') };
    }
  }

  /** Deletes the account on the server, then clears the local session. Keeps the session when the server refuses. */
  async deleteAccount(confirmEmail: string): Promise<AuthOutcome> {
    try {
      await firstValueFrom(this.http.post<DeleteAccountResponse>('/api/me/delete', { confirmEmail }));
    } catch (error) {
      return { ok: false, message: accountErrorMessage(error, 'Could not delete your account. Try again later.') };
    }
    try {
      // The login no longer exists, so GoTrue may refuse. supabase-js still removes the local session.
      await this.client?.signOut();
    } catch {
      // Ignored on purpose. The local state is cleared below.
    }
    this.applySession(null);
    return { ok: true };
  }
}

function accountErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 429) {
      return 'Too many requests, try again later.';
    }
    if (error.status === 409 && typeof error.error?.message === 'string') {
      return error.error.message;
    }
    if (error.status === 400) {
      return 'The email address does not match your account.';
    }
  }
  return fallback;
}

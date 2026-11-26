// Spec for libs/auth/auth-store.ts. Lives here because the libs have no test target.
import { vi } from 'vitest';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AUTH_CLIENT, AuthStore, authInterceptor } from '@comp-pulse/auth';
import { FakeAuthClient } from './fixtures';

const CONFIG = { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' };
const SESSION = { accessToken: 'token-1', userId: 'user-1' };

describe('AuthStore', () => {
  let client: FakeAuthClient;
  let http: HttpTestingController;
  let store: AuthStore;

  beforeEach(() => {
    client = new FakeAuthClient();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AUTH_CLIENT, useValue: async () => client },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(AuthStore);
  });

  async function start(): Promise<void> {
    store.start();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() => expect(store.ready()).toBe(true));
  }

  async function answerProfile(isAdmin: boolean): Promise<void> {
    await vi.waitFor(() => http.expectOne('/api/me').flush({ id: 'user-1', email: 'user@example.com', isAdmin }));
  }

  it('starts signed out and not ready', () => {
    expect(store.status()).toBe('starting');
    expect(store.ready()).toBe(false);
    expect(store.accessToken()).toBeNull();
    expect(store.userId()).toBeNull();
    expect(store.profile()).toBeNull();
    expect(store.recovery()).toBe(false);
  });

  it('starts anonymous when there is no stored session', async () => {
    await start();
    expect(store.settled()).toBe(true);
    expect(store.isAuthenticated()).toBe(false);
    expect(store.isAdmin()).toBe(false);
    expect(store.unavailable()).toBe(false);
  });

  it('starts once however often start is called', async () => {
    store.start();
    store.start();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() => expect(store.ready()).toBe(true));
    http.verify();
  });

  it('restores a stored session and loads the profile with the bearer token', async () => {
    client.session = SESSION;
    store.start();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() => {
      const request = http.expectOne('/api/me');
      expect(request.request.headers.get('Authorization')).toBe('Bearer token-1');
      request.flush({ id: 'user-1', email: 'user@example.com', isAdmin: true });
    });
    expect(store.accessToken()).toBe('token-1');
    expect(store.isAuthenticated()).toBe(true);
    expect(store.isAdmin()).toBe(true);
    expect(store.email()).toBe('user@example.com');
  });

  it('is not settled while the profile is loading', async () => {
    client.session = SESSION;
    store.start();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() => expect(store.ready()).toBe(true));
    expect(store.settled()).toBe(false);
    await answerProfile(false);
    expect(store.settled()).toBe(true);
  });

  it('cancels a stale profile request when a newer session arrives', async () => {
    client.session = SESSION;
    store.start();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() => expect(store.ready()).toBe(true));
    client.emit('SIGNED_IN', { accessToken: 'token-2', userId: 'user-2' });
    const [stale, fresh] = http.match('/api/me');
    expect(stale.cancelled).toBe(true);
    expect(fresh.request.headers.get('Authorization')).toBe('Bearer token-2');
    fresh.flush({ id: 'user-2', email: 'two@example.com', isAdmin: false });
    expect(store.profile()?.id).toBe('user-2');
    expect(store.settled()).toBe(true);
  });

  it('signs in with a password and exposes the profile', async () => {
    await start();
    const result = firstValueFrom(store.signIn('user@example.com', 'password-1'));
    await answerProfile(false);
    expect(await result).toEqual({ status: 'ok' });
    expect(client.calls).toEqual(['signIn:user@example.com']);
    expect(store.userId()).toBe('user-1');
    expect(store.isAdmin()).toBe(false);
  });

  it('maps a wrong password and an unconfirmed email to readable outcomes', async () => {
    await start();
    client.signInResult = { error: { message: 'Invalid login credentials', code: 'invalid_credentials' } };
    expect(await firstValueFrom(store.signIn('a@b.co', 'password-1'))).toEqual({
      status: 'error',
      message: 'Incorrect email or password.',
    });
    client.signInResult = { error: { message: 'Email not confirmed', code: 'email_not_confirmed' } };
    expect(await firstValueFrom(store.signIn('a@b.co', 'password-1'))).toMatchObject({
      status: 'error',
      canResend: true,
    });
    expect(store.isAuthenticated()).toBe(false);
  });

  it('gives the same check-your-email result for new and already-registered addresses', async () => {
    await start();
    client.signUpResult = { error: null, hasSession: false };
    const fresh = await firstValueFrom(store.signUp('new@example.com', 'password-1'));
    const taken = await firstValueFrom(store.signUp('taken@example.com', 'password-1'));
    expect(fresh.status).toBe('check-email');
    expect(taken).toEqual(fresh);
    expect(store.isAuthenticated()).toBe(false);
  });

  it('clears the session and profile on sign-out and calls the client', async () => {
    client.session = SESSION;
    store.start();
    http.expectOne('/api/config').flush(CONFIG);
    await answerProfile(true);
    store.signOut();
    expect(store.isAuthenticated()).toBe(false);
    expect(store.profile()).toBeNull();
    expect(store.accessToken()).toBeNull();
    expect(store.ready()).toBe(true);
    await vi.waitFor(() => expect(client.calls).toContain('signOut'));
  });

  it('stays usable when /api/config fails', async () => {
    store.start();
    http.expectOne('/api/config').flush('nope', { status: 503, statusText: 'Service Unavailable' });
    await vi.waitFor(() => expect(store.ready()).toBe(true));
    expect(store.status()).toBe('unavailable');
    expect(store.unavailable()).toBe(true);
    expect(store.settled()).toBe(true);
    expect(store.isAuthenticated()).toBe(false);
  });

  it('answers every action with the unavailable outcome while there is no client', async () => {
    store.start();
    http.expectOne('/api/config').flush('nope', { status: 503, statusText: 'Service Unavailable' });
    await vi.waitFor(() => expect(store.unavailable()).toBe(true));
    const outcome = await firstValueFrom(store.signIn('a@b.co', 'password-1'));
    expect(outcome).toMatchObject({ status: 'error', message: expect.stringContaining('unavailable') });
    expect(await firstValueFrom(store.signUp('a@b.co', 'password-1'))).toEqual(outcome);
    expect(await firstValueFrom(store.updatePassword('password-1'))).toEqual(outcome);
  });

  it('routes to the reset page when a recovery link is opened', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await start();
    client.emit('PASSWORD_RECOVERY', SESSION);
    expect(navigate).toHaveBeenCalledWith('/auth/reset-password');
    expect(store.recovery()).toBe(true);
    await answerProfile(false);
  });

  it('updatePassword rejects a short password and clears recovery on success', async () => {
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await start();
    client.emit('PASSWORD_RECOVERY', SESSION);
    await answerProfile(false);
    expect(await firstValueFrom(store.updatePassword('short'))).toEqual({
      status: 'error',
      message: 'Use at least 8 characters.',
    });
    expect(store.recovery()).toBe(true);
    expect(await firstValueFrom(store.updatePassword('long-enough'))).toEqual({ status: 'ok' });
    expect(store.recovery()).toBe(false);
  });
});

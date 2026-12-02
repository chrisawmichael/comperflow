import { vi } from 'vitest';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { AUTH_CLIENT, AUTH_PROVIDERS, AuthStore, adminGuard, authGuard, authInterceptor } from '@comp-pulse/auth';
import { LoginPage } from '../../../../libs/auth/login-page';
import { Observable, firstValueFrom, of } from 'rxjs';
import { FakeAuthClient, FakeAuthStore } from './fixtures';

const CONFIG = { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' };
const SESSION = { accessToken: 'token-1', userId: 'user-1' };

describe('authInterceptor', () => {
  let http: HttpClient;
  let controller: HttpTestingController;
  let client: FakeAuthClient;

  beforeEach(() => {
    client = new FakeAuthClient();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AUTH_CLIENT, useValue: async () => client },
      ],
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
  });

  async function startSignedIn(): Promise<void> {
    client.session = SESSION;
    const store = TestBed.inject(AuthStore);
    store.start();
    controller.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() =>
      controller.expectOne('/api/me').flush({ id: 'user-1', email: 'user@example.com', isAdmin: false }),
    );
  }

  it('adds the bearer token to /api/ requests only', async () => {
    await startSignedIn();
    http.get('/api/me').subscribe();
    expect(controller.expectOne('/api/me').request.headers.get('Authorization')).toBe('Bearer token-1');
    http.get('https://other.example/api/me').subscribe();
    expect(controller.expectOne('https://other.example/api/me').request.headers.has('Authorization')).toBe(false);
    http.get('/assets/data.json').subscribe();
    expect(controller.expectOne('/assets/data.json').request.headers.has('Authorization')).toBe(false);
  });

  it('adds nothing when signed out', () => {
    http.get('/api/me').subscribe();
    expect(controller.expectOne('/api/me').request.headers.has('Authorization')).toBe(false);
  });
});

describe('route guards', () => {
  let auth: FakeAuthStore;

  beforeEach(() => {
    auth = new FakeAuthStore();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthStore, useValue: auth }],
    });
  });

  const route = {} as ActivatedRouteSnapshot;
  const state = { url: '/secret?tab=1' } as RouterStateSnapshot;

  async function run(guard: typeof authGuard): Promise<boolean | string> {
    const pending = firstValueFrom(
      TestBed.runInInjectionContext(() => guard(route, state)) as Observable<boolean | UrlTree>,
    );
    TestBed.tick();
    const result = await pending;
    return result instanceof UrlTree ? TestBed.inject(Router).serializeUrl(result) : result;
  }

  it('authGuard sends an anonymous visitor to login with a return URL', async () => {
    auth.signedOut();
    expect(await run(authGuard)).toBe('/login?returnUrl=%2Fsecret%3Ftab%3D1');
  });

  it('waits until the session and profile are settled before deciding', async () => {
    auth.settled.set(false);
    let decided = false;
    const pending = firstValueFrom(
      TestBed.runInInjectionContext(() => authGuard(route, state)) as Observable<boolean | UrlTree>,
    ).then((result) => {
      decided = true;
      return result;
    });
    TestBed.tick();
    await Promise.resolve();
    expect(decided).toBe(false);
    auth.settled.set(true);
    TestBed.tick();
    expect(await pending).toBe(true);
  });

  it('authGuard lets a signed-in user through', async () => {
    expect(await run(authGuard)).toBe(true);
  });

  it('adminGuard sends an anonymous visitor to login', async () => {
    auth.signedOut();
    expect(await run(adminGuard)).toBe('/login?returnUrl=%2Fsecret%3Ftab%3D1');
  });

  it('adminGuard sends a signed-in non-admin to /forbidden', async () => {
    auth.signedIn(false);
    expect(await run(adminGuard)).toBe('/forbidden');
  });

  it('adminGuard denies when the profile lookup failed', async () => {
    auth.profile.set(null);
    expect(await run(adminGuard)).toBe('/forbidden');
  });

  it('adminGuard lets an admin through', async () => {
    auth.signedIn(true);
    expect(await run(adminGuard)).toBe(true);
  });
});

describe('LoginPage', () => {
  let auth: FakeAuthStore;
  let fixture: ComponentFixture<LoginPage>;

  beforeEach(async () => {
    auth = new FakeAuthStore();
    auth.signedOut();
    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [provideRouter([]), { provide: AuthStore, useValue: auth }],
    }).compileComponents();
    fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
  });

  function element<T extends HTMLElement>(testId: string): T {
    const found = (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${testId}"]`);
    if (!found) {
      throw new Error(`Expected to find ${testId}`);
    }
    return found as T;
  }

  function has(testId: string): boolean {
    return (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${testId}"]`) !== null;
  }

  function type(testId: string, value: string): void {
    const input = element<HTMLInputElement>(testId);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  async function submit(): Promise<void> {
    element<HTMLButtonElement>('submit').click();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('lists every configured provider', () => {
    expect(AUTH_PROVIDERS.map((provider) => provider.id)).toEqual(['google']);
    expect(element('provider-google').textContent).toContain('Continue with Google');
  });

  it('shows a decorative brand icon on every provider button', () => {
    for (const id of ['google']) {
      const icon = element(`provider-${id}`).querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('starts the provider flow when its button is clicked', () => {
    element<HTMLButtonElement>('provider-google').click();
    expect(auth.signInWithProvider).toHaveBeenCalledWith('google');
  });

  it('rejects a malformed email without calling the service', async () => {
    type('email', 'not-an-email');
    type('password', 'password-1');
    await submit();
    expect(element('error').textContent).toContain('valid email');
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it('requires 8 characters when creating an account', async () => {
    element<HTMLButtonElement>('toggle-mode').click();
    fixture.detectChanges();
    type('email', 'new@example.com');
    type('password', '1234567');
    await submit();
    expect(element('error').textContent).toContain('at least 8');
    expect(auth.signUp).not.toHaveBeenCalled();
    type('password', '12345678');
    await submit();
    expect(auth.signUp).toHaveBeenCalledWith('new@example.com', '12345678');
    expect(element('check-email').textContent).toContain('confirm your email');
  });

  it('signs in with a valid email and password', async () => {
    type('email', 'user@example.com');
    type('password', 'password-1');
    await submit();
    expect(auth.signIn).toHaveBeenCalledWith('user@example.com', 'password-1');
  });

  it('shows the resend option when the email is not confirmed', async () => {
    auth.signIn.mockReturnValueOnce(
      of({ status: 'error' as const, message: 'Confirm your email address first.', canResend: true }),
    );
    type('email', 'user@example.com');
    type('password', 'password-1');
    await submit();
    expect(element('error').textContent).toContain('Confirm your email');
    element<HTMLButtonElement>('resend-confirmation').click();
    expect(auth.resendConfirmation).toHaveBeenCalledWith('user@example.com');
  });

  it('requests a password reset from the forgot-password link', async () => {
    type('email', 'user@example.com');
    element<HTMLButtonElement>('forgot-password').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(auth.requestPasswordReset).toHaveBeenCalledWith('user@example.com');
    expect(has('check-email')).toBe(true);
  });
});

import { vi } from 'vitest';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { Router, UrlTree, provideRouter, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import {
  AUTH_CLIENT,
  AUTH_PROVIDERS,
  AuthService,
  AuthSessionStore,
  adminGuard,
  authGuard,
  authInterceptor,
  safeReturnUrl,
} from '@comp-pulse/auth';
import { LoginPage } from '../../../../libs/auth/login-page';
import { FakeAuthClient, FakeAuthService } from './fixtures';

const CONFIG = { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' };
const SESSION = { accessToken: 'token-1', userId: 'user-1' };

describe('AuthService', () => {
  let client: FakeAuthClient;
  let http: HttpTestingController;
  let service: AuthService;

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
    service = TestBed.inject(AuthService);
  });

  async function start(): Promise<void> {
    const started = service.init();
    http.expectOne('/api/config').flush(CONFIG);
    await started;
  }

  async function answerProfile(isAdmin: boolean): Promise<void> {
    await vi.waitFor(() =>
      http.expectOne('/api/me').flush({ id: 'user-1', email: 'user@example.com', isAdmin }),
    );
  }

  it('starts anonymous when there is no stored session', async () => {
    await start();
    expect(service.ready()).toBe(true);
    expect(service.isAuthenticated()).toBe(false);
    expect(service.isAdmin()).toBe(false);
    expect(service.unavailable()).toBe(false);
  });

  it('restores a stored session and loads the profile with the bearer token', async () => {
    client.session = SESSION;
    const started = service.init();
    http.expectOne('/api/config').flush(CONFIG);
    await vi.waitFor(() => {
      const request = http.expectOne('/api/me');
      expect(request.request.headers.get('Authorization')).toBe('Bearer token-1');
      request.flush({ id: 'user-1', email: 'user@example.com', isAdmin: true });
    });
    await started;
    expect(service.isAuthenticated()).toBe(true);
    expect(service.isAdmin()).toBe(true);
    expect(service.email()).toBe('user@example.com');
  });

  it('signs in with a password and exposes the profile', async () => {
    await start();
    const result = service.signIn('user@example.com', 'password-1');
    await answerProfile(false);
    expect(await result).toEqual({ ok: true });
    expect(client.calls).toEqual(['signIn:user@example.com']);
    expect(service.userId()).toBe('user-1');
    expect(service.isAdmin()).toBe(false);
  });

  it('maps a wrong password and an unconfirmed email to readable messages', async () => {
    await start();
    client.signInResult = { error: { message: 'Invalid login credentials', code: 'invalid_credentials' } };
    expect(await service.signIn('a@b.co', 'password-1')).toEqual({ ok: false, message: 'Incorrect email or password.' });
    client.signInResult = { error: { message: 'Email not confirmed', code: 'email_not_confirmed' } };
    const unconfirmed = await service.signIn('a@b.co', 'password-1');
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.canResend).toBe(true);
    expect(service.isAuthenticated()).toBe(false);
  });

  it('gives the same check-your-email result for new and already-registered addresses', async () => {
    await start();
    client.signUpResult = { error: null, hasSession: false };
    expect(await service.signUp('new@example.com', 'password-1')).toEqual({ ok: true, checkEmail: true });
    expect(await service.signUp('taken@example.com', 'password-1')).toEqual({ ok: true, checkEmail: true });
    expect(service.isAuthenticated()).toBe(false);
  });

  it('clears the session and profile on sign-out', async () => {
    client.session = SESSION;
    const started = service.init();
    http.expectOne('/api/config').flush(CONFIG);
    await answerProfile(true);
    await started;
    await service.signOut();
    expect(client.calls).toContain('signOut');
    expect(service.isAuthenticated()).toBe(false);
    expect(service.profile()).toBeNull();
    expect(TestBed.inject(AuthSessionStore).accessToken()).toBeNull();
  });

  it('stays usable when /api/config fails, and whenReady still resolves', async () => {
    const started = service.init();
    http.expectOne('/api/config').flush('nope', { status: 503, statusText: 'Service Unavailable' });
    await started;
    await service.whenReady();
    expect(service.ready()).toBe(true);
    expect(service.unavailable()).toBe(true);
    expect(service.isAuthenticated()).toBe(false);
    expect((await service.signIn('a@b.co', 'password-1')).ok).toBe(false);
  });

  it('routes to the reset page when a recovery link is opened', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await start();
    client.emit('PASSWORD_RECOVERY', SESSION);
    expect(navigate).toHaveBeenCalledWith('/auth/reset-password');
    expect(service.recovery()).toBe(true);
    await answerProfile(false);
  });

  it('only accepts same-site return URLs', () => {
    expect(safeReturnUrl('/competitions?x=1')).toBe('/competitions?x=1');
    expect(safeReturnUrl('https://evil.example')).toBe('/');
    expect(safeReturnUrl('//evil.example')).toBe('/');
    expect(safeReturnUrl(null)).toBe('/');
  });
});

describe('authInterceptor', () => {
  let http: HttpClient;
  let controller: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
  });

  it('adds the bearer token to /api/ requests only', () => {
    TestBed.inject(AuthSessionStore).setSession('token-1', 'user-1');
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
  let auth: FakeAuthService;

  beforeEach(() => {
    auth = new FakeAuthService();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    });
  });

  const route = {} as ActivatedRouteSnapshot;
  const state = { url: '/secret?tab=1' } as RouterStateSnapshot;

  async function run(guard: typeof authGuard): Promise<boolean | string> {
    const result = await TestBed.runInInjectionContext(() => guard(route, state));
    return result instanceof UrlTree ? TestBed.inject(Router).serializeUrl(result) : (result as boolean);
  }

  it('authGuard sends an anonymous visitor to login with a return URL', async () => {
    auth.signedOut();
    expect(await run(authGuard)).toBe('/login?returnUrl=%2Fsecret%3Ftab%3D1');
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
  let auth: FakeAuthService;
  let fixture: ComponentFixture<LoginPage>;

  beforeEach(async () => {
    auth = new FakeAuthService();
    auth.signedOut();
    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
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
    auth.signIn.mockResolvedValueOnce({ ok: false, message: 'Confirm your email address first.', canResend: true });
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

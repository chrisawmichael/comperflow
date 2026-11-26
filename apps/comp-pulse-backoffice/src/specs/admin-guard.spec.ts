import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '@comp-pulse/auth';
import type { MeResponse } from '@comp-pulse/shared-models';
import { routes } from '../app/app.routes';

/** Minimal stand-in for AuthService: just what the guard reads. */
class FakeAuth {
  readonly userId = signal<string | null>(null);
  readonly profile = signal<MeResponse | null>(null);
  readonly isAuthenticated = computed(() => this.userId() !== null);
  readonly isAdmin = computed(() => this.profile()?.isAdmin === true);
  whenReady(): Promise<void> {
    return Promise.resolve();
  }
}

let auth: FakeAuth;
let router: Router;

beforeEach(() => {
  auth = new FakeAuth();
  TestBed.configureTestingModule({
    providers: [provideRouter(routes), { provide: AuthService, useValue: auth }],
  });
  router = TestBed.inject(Router);
});

describe('Review route admin guard', () => {
  it('sends an anonymous visitor to /login', async () => {
    await router.navigateByUrl('/');
    expect(router.url).toBe('/login?returnUrl=%2F');
  });

  it('sends a signed-in non-admin to /forbidden', async () => {
    auth.userId.set('user-1');
    auth.profile.set({ id: 'user-1', email: 'user@example.com', isAdmin: false });
    await router.navigateByUrl('/');
    expect(router.url).toBe('/forbidden');
  });

  it('denies access when the profile lookup failed', async () => {
    auth.userId.set('user-1');
    await router.navigateByUrl('/');
    expect(router.url).toBe('/forbidden');
  });

  it('lets an admin reach the review page', async () => {
    auth.userId.set('user-1');
    auth.profile.set({ id: 'user-1', email: 'admin@example.com', isAdmin: true });
    await router.navigateByUrl('/');
    expect(router.url).toBe('/');
  });

  it('keeps the login page open to anonymous visitors', async () => {
    await router.navigateByUrl('/login');
    expect(router.url).toBe('/login');
  });
});

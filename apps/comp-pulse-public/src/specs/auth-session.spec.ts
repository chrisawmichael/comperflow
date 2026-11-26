// Spec for libs/auth/auth-session.ts. Lives here because the libs have no test target.
import { TestBed } from '@angular/core/testing';
import { AuthSessionStore } from '@comp-pulse/auth';

describe('AuthSessionStore', () => {
  let store: AuthSessionStore;

  beforeEach(() => {
    store = TestBed.inject(AuthSessionStore);
  });

  it('starts signed out and not ready', () => {
    expect(store.accessToken()).toBeNull();
    expect(store.userId()).toBeNull();
    expect(store.profile()).toBeNull();
    expect(store.ready()).toBe(false);
    expect(store.unavailable()).toBe(false);
    expect(store.recovery()).toBe(false);
  });

  it('sets the token and user id on sign-in', () => {
    store.setSession('token-1', 'user-1');
    expect(store.accessToken()).toBe('token-1');
    expect(store.userId()).toBe('user-1');
  });

  it('clearing the session resets the token, user id and profile only', () => {
    store.setSession('token-1', 'user-1');
    store.setProfile({ id: 'user-1', email: 'user@example.com', isAdmin: false });
    store.setReady(true);
    store.clearSession();
    expect(store.accessToken()).toBeNull();
    expect(store.userId()).toBeNull();
    expect(store.profile()).toBeNull();
    expect(store.ready()).toBe(true);
  });

  it('tracks the ready, unavailable and recovery flags', () => {
    store.setReady(true);
    store.setUnavailable(true);
    store.setRecovery(true);
    expect([store.ready(), store.unavailable(), store.recovery()]).toEqual([true, true, true]);
    store.setRecovery(false);
    expect(store.recovery()).toBe(false);
  });
});

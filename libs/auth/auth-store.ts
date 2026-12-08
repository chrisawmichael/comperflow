import { HttpClient } from '@angular/common/http';
import { computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { AuthConfigResponse, MeResponse } from '@comperflow/shared-models';
import { patchState, signalStore, withComputed, withMethods, withProps, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, Observable, catchError, defer, exhaustMap, from, map, merge, of, pipe, switchMap, tap } from 'rxjs';
import { AUTH_CLIENT, type AuthClient, type AuthProviderId, type AuthSessionInfo } from './auth-client';
import { MIN_PASSWORD_LENGTH, UNAVAILABLE, signInError, type AuthOutcome } from './auth-outcome';

interface AuthState {
  /** `starting` until the stored session is applied. `unavailable` when the API config or auth client failed to load. */
  status: 'starting' | 'ready' | 'unavailable';
  accessToken: string | null;
  userId: string | null;
  avatarUrl: string | null;
  name: string | null;
  profile: MeResponse | null;
  profileLoading: boolean;
  /** True after a password-recovery link was opened. */
  recovery: boolean;
}

const OK: AuthOutcome = { status: 'ok' };

/** Session, profile and sign-in actions. The interceptor reads `accessToken` from here. */
export const AuthStore = signalStore(
  { providedIn: 'root' },
  withState<AuthState>({
    status: 'starting',
    accessToken: null,
    userId: null,
    avatarUrl: null,
    name: null,
    profile: null,
    profileLoading: false,
    recovery: false,
  }),
  // A signal, because the store freezes its state in dev mode and that would freeze the Supabase client.
  withProps(() => ({ _client: signal<AuthClient | null>(null) })),
  withComputed((store) => ({
    /** The stored session is applied and the token is known, whether or not sign-in is available. */
    ready: computed(() => store.status() !== 'starting'),
    unavailable: computed(() => store.status() === 'unavailable'),
    isAuthenticated: computed(() => store.userId() !== null),
    isAdmin: computed(() => store.profile()?.isAdmin === true),
    email: computed(() => store.profile()?.email ?? null),
  })),
  withComputed((store) => ({
    /** Ready, and the profile lookup for a restored session is done. Guards and the account UI wait for this. */
    settled: computed(() => store.ready() && !store.profileLoading()),
  })),
  withMethods((store) => {
    const http = inject(HttpClient);
    const router = inject(Router);
    const createClient = inject(AUTH_CLIENT);
    const redirectUrl = (): string => `${globalThis.location.origin}/auth/callback`;

    /** The one place that checks the client exists. Every action goes through it. */
    const withClient = (action: (client: AuthClient) => Promise<AuthOutcome>): Observable<AuthOutcome> =>
      defer(() => {
        const client = store._client();
        return client ? from(action(client)) : of(UNAVAILABLE);
      });

    // switchMap: a newer user cancels a profile request still in flight.
    const loadProfile = rxMethod<string | null>(
      pipe(
        switchMap((userId) =>
          userId === null
            ? of<MeResponse | null>(null)
            : http.get<MeResponse>('/api/me').pipe(catchError(() => of<MeResponse | null>(null))),
        ),
        tap((profile) => patchState(store, { profile, profileLoading: false })),
      ),
    );

    const applySession = (session: AuthSessionInfo | null): void => {
      if (!session) {
        patchState(store, { accessToken: null, userId: null, avatarUrl: null, name: null });
        loadProfile(null);
        return;
      }
      const needsProfile = store.userId() !== session.userId || (store.profile() === null && !store.profileLoading());
      patchState(store, {
        accessToken: session.accessToken,
        userId: session.userId,
        avatarUrl: session.avatarUrl ?? null,
        name: session.name ?? null,
        ...(needsProfile ? { profile: null, profileLoading: true } : {}),
      });
      if (needsProfile) {
        loadProfile(session.userId);
      }
    };

    const refreshSession = async (client: AuthClient): Promise<void> => applySession(await client.getSession());

    return {
      /** Loads the API config, creates the auth client and applies the stored session. Safe to call more than once. */
      start: rxMethod<void>(
        pipe(
          exhaustMap(() =>
            http.get<AuthConfigResponse>('/api/config').pipe(
              switchMap((config) => from(createClient(config))),
              switchMap((client) => {
                store._client.set(client);
                return merge(
                  new Observable<never>(() =>
                    client.onAuthStateChange((event, session) => {
                      applySession(session);
                      if (event === 'PASSWORD_RECOVERY') {
                        patchState(store, { recovery: true });
                        void router.navigateByUrl('/auth/reset-password');
                      }
                    }),
                  ),
                  from(client.getSession()).pipe(
                    tap((session) => {
                      applySession(session);
                      patchState(store, { status: 'ready' });
                    }),
                  ),
                );
              }),
              catchError(() => {
                store._client.set(null);
                patchState(store, { status: 'unavailable' });
                return EMPTY;
              }),
            ),
          ),
        ),
      ),

      signUp: (email: string, password: string): Observable<AuthOutcome> =>
        withClient(async (client) => {
          const result = await client.signUp(email, password, redirectUrl());
          if (result.error) {
            return { status: 'error', message: result.error.message };
          }
          if (result.hasSession) {
            await refreshSession(client);
            return OK;
          }
          // New and already-registered addresses get the same answer, so the form cannot be used to probe accounts.
          return {
            status: 'check-email',
            message: 'We sent a link to confirm your email address. Open it to finish creating your account.',
          };
        }),

      signIn: (email: string, password: string): Observable<AuthOutcome> =>
        withClient(async (client) => {
          const { error } = await client.signInWithPassword(email, password);
          if (error) {
            return signInError(error);
          }
          await refreshSession(client);
          return OK;
        }),

      signInWithProvider: (provider: AuthProviderId): Observable<AuthOutcome> =>
        withClient(async (client) => {
          const { error } = await client.signInWithOAuth(provider, redirectUrl());
          return error ? { status: 'error', message: error.message } : OK;
        }),

      resendConfirmation: (email: string): Observable<AuthOutcome> =>
        withClient(async (client) => {
          const { error } = await client.resendConfirmation(email, redirectUrl());
          return error
            ? { status: 'error', message: error.message }
            : { status: 'check-email', message: 'We sent the confirmation link again.' };
        }),

      requestPasswordReset: (email: string): Observable<AuthOutcome> =>
        withClient(async (client) => {
          const { error } = await client.resetPasswordForEmail(email, redirectUrl());
          return error
            ? { status: 'error', message: error.message }
            : {
                status: 'check-email',
                message: 'If that address has an account, we sent a link to choose a new password.',
              };
        }),

      updatePassword: (password: string): Observable<AuthOutcome> =>
        withClient(async (client) => {
          if (password.length < MIN_PASSWORD_LENGTH) {
            return { status: 'error', message: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
          }
          const { error } = await client.updatePassword(password);
          if (error) {
            return { status: 'error', message: error.message };
          }
          patchState(store, { recovery: false });
          return OK;
        }),

      /** Clears the local session at once, then asks the auth client to sign out. A client failure is ignored. */
      signOut: rxMethod<void>(
        pipe(
          map(() => store._client()),
          tap(() => applySession(null)),
          switchMap((client) => (client ? defer(() => client.signOut()).pipe(catchError(() => EMPTY)) : EMPTY)),
        ),
      ),
    };
  }),
);

export type AuthStore = InstanceType<typeof AuthStore>;

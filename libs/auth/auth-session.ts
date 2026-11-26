import type { MeResponse } from '@comp-pulse/shared-models';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';

interface AuthSessionState {
  accessToken: string | null;
  userId: string | null;
  profile: MeResponse | null;
  /** True once start-up finished, whether or not sign-in is available. */
  ready: boolean;
  /** True when the API config or the auth client could not be loaded. The app stays usable anonymously. */
  unavailable: boolean;
  /** True after a password-recovery link was opened. */
  recovery: boolean;
}

/** Holds the session state. AuthService writes it; the interceptor reads the token without a cycle. */
export const AuthSessionStore = signalStore(
  { providedIn: 'root' },
  withState<AuthSessionState>({
    accessToken: null,
    userId: null,
    profile: null,
    ready: false,
    unavailable: false,
    recovery: false,
  }),
  withMethods((store) => ({
    setSession(accessToken: string, userId: string): void {
      patchState(store, { accessToken, userId });
    },
    /** Signs out locally: drops the token, the user id and the profile. */
    clearSession(): void {
      patchState(store, { accessToken: null, userId: null, profile: null });
    },
    setProfile(profile: MeResponse | null): void {
      patchState(store, { profile });
    },
    setReady(ready: boolean): void {
      patchState(store, { ready });
    },
    setUnavailable(unavailable: boolean): void {
      patchState(store, { unavailable });
    },
    setRecovery(recovery: boolean): void {
      patchState(store, { recovery });
    },
  })),
);

export type AuthSessionStore = InstanceType<typeof AuthSessionStore>;

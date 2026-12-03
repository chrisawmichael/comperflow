import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, Observable, catchError, pipe, switchMap, tap } from 'rxjs';
import { withRequestState } from '@comperflow/store-features';
import type { AuthOutcome } from './auth-outcome';

/** Busy, error and result state for one auth form. Each page provides its own instance. */
export const AuthFormStore = signalStore(
  withRequestState(),
  withState<{ checkEmail: string | null; canResend: boolean; succeeded: boolean }>({
    checkEmail: null,
    canResend: false,
    succeeded: false,
  }),
  withMethods((store) => ({
    /** Runs one auth action and shows its outcome. A newer action replaces one still running. */
    // An object, because rxMethod would treat a bare function as a signal and a bare Observable as a stream of inputs.
    run: rxMethod<{ readonly outcome: Observable<AuthOutcome> }>(
      pipe(
        tap(() => {
          store.beginRequest();
          patchState(store, { canResend: false, succeeded: false });
        }),
        switchMap(({ outcome }) =>
          outcome.pipe(
            tap((outcome) => {
              switch (outcome.status) {
                case 'ok':
                  store.endRequest();
                  patchState(store, { succeeded: true });
                  break;
                case 'check-email':
                  store.endRequest();
                  patchState(store, { checkEmail: outcome.message });
                  break;
                case 'error':
                  store.endRequest(outcome.message);
                  patchState(store, { canResend: outcome.canResend === true });
                  break;
              }
            }),
            catchError(() => {
              store.endRequest('Something went wrong. Try again.');
              return EMPTY;
            }),
          ),
        ),
      ),
    ),
    /** Shows a message from local validation, without calling the auth client. */
    reject(message: string): void {
      patchState(store, { canResend: false });
      store.endRequest(message);
    },
    dismissCheckEmail(): void {
      patchState(store, { checkEmail: null });
    },
    reset(): void {
      patchState(store, { error: null, canResend: false });
    },
  })),
);

export type AuthFormStore = InstanceType<typeof AuthFormStore>;

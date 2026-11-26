import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject } from '@angular/core';
import type { DeleteAccountResponse, MyDataExport } from '@comp-pulse/shared-models';
import { withRequestState } from '@comp-pulse/store-features';
import { patchState, signalStore, withComputed, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, catchError, exhaustMap, pipe, tap } from 'rxjs';
import { AuthStore } from './auth-store';
import { downloadJson } from './download';

/** Download and delete for the account page. Provided by the page, so it dies with it. */
export const AccountStore = signalStore(
  withRequestState(),
  withState<{ action: 'export' | 'delete' | null; deleted: boolean }>({ action: null, deleted: false }),
  withComputed((store) => ({
    exportError: computed(() => (store.action() === 'export' ? store.error() : null)),
    deleteError: computed(() => (store.action() === 'delete' ? store.error() : null)),
  })),
  withMethods((store) => {
    const http = inject(HttpClient);
    const auth = inject(AuthStore);
    return {
      // exhaustMap: a second click while a request runs is ignored, and a delete is never cancelled.
      exportData: rxMethod<void>(
        pipe(
          tap(() => {
            store.beginRequest();
            patchState(store, { action: 'export' });
          }),
          exhaustMap(() =>
            http.get<MyDataExport>('/api/me/export').pipe(
              tap((data) => {
                downloadJson(`comp-pulse-data-${data.exportedAt.slice(0, 10)}.json`, data);
                store.endRequest();
              }),
              catchError((error: unknown) => {
                store.endRequest(accountErrorMessage(error, 'Could not download your data. Try again later.'));
                return EMPTY;
              }),
            ),
          ),
        ),
      ),
      /** Deletes the account on the server, then clears the local session. Keeps the session when the server refuses. */
      deleteAccount: rxMethod<string>(
        pipe(
          tap(() => {
            store.beginRequest();
            patchState(store, { action: 'delete' });
          }),
          exhaustMap((confirmEmail) =>
            http.post<DeleteAccountResponse>('/api/me/delete', { confirmEmail }).pipe(
              tap(() => {
                // The login no longer exists, so GoTrue may refuse. signOut ignores that and still clears local state.
                auth.signOut();
                store.endRequest();
                patchState(store, { deleted: true });
              }),
              catchError((error: unknown) => {
                store.endRequest(accountErrorMessage(error, 'Could not delete your account. Try again later.'));
                return EMPTY;
              }),
            ),
          ),
        ),
      ),
    };
  }),
);

export type AccountStore = InstanceType<typeof AccountStore>;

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

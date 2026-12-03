import { HttpClient } from '@angular/common/http';
import { computed, inject } from '@angular/core';
import type { DeleteAccountResponse, MyDataExport } from '@comperflow/shared-models';
import { readApiError, withRequestState } from '@comperflow/store-features';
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
                downloadJson(`comperflow-data-${data.exportedAt.slice(0, 10)}.json`, data);
                store.endRequest();
              }),
              catchError((error: unknown) => {
                store.endRequest(accountError(error, 'Could not download your data. Try again later.'));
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
                store.endRequest(accountError(error, 'Could not delete your account. Try again later.'));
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

const ACCOUNT_ERROR_COPY: Readonly<Record<string, string>> = {
  rate_limited: 'Too many requests, try again later.',
  invalid_request: 'The email address does not match your account.',
};

function accountError(error: unknown, fallback: string): string {
  const body = readApiError(error);
  if (body === null) {
    return fallback;
  }
  // The API words its own admin refusal, so show it as sent.
  return body.code === 'conflict' ? body.message : (ACCOUNT_ERROR_COPY[body.code] ?? fallback);
}

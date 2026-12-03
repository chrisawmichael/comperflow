import { inject } from '@angular/core';
import type { TermsFindings, TermsReadRequest } from '@comperflow/shared-models';
import { apiErrorMessage } from '@comperflow/store-features';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, of, pipe, switchMap, tap } from 'rxjs';
import { BackofficeApiService } from '../services/backoffice-api.service';

interface TermsState {
  /** The listing the request, error or findings belong to; null when idle. */
  competitionId: string | null;
  loading: boolean;
  error: string | null;
  source: 'url' | 'text' | null;
  findings: TermsFindings | null;
}

const IDLE: TermsState = { competitionId: null, loading: false, error: null, source: null, findings: null };

/**
 * What the terms and conditions of the selected listing say. The findings are
 * suggestions only: nothing here changes the draft or saves anything.
 */
export const TermsStore = signalStore(
  { providedIn: 'root' },
  withState<TermsState>(IDLE),
  withMethods((store) => {
    const api = inject(BackofficeApiService);
    const run = rxMethod<TermsReadRequest>(
      pipe(
        switchMap((request) =>
          api.readTerms(request).pipe(
            tap((response) => {
              // A response for a listing that is no longer the one being read is dropped.
              if (store.competitionId() === request.competitionId) {
                patchState(store, { loading: false, source: response.source, findings: response.findings });
              }
            }),
            catchError((error: unknown) => {
              if (store.competitionId() === request.competitionId) {
                patchState(store, { loading: false, error: apiErrorMessage(error) });
              }
              return of(null);
            }),
          ),
        ),
      ),
    );
    return {
      read(request: TermsReadRequest): void {
        patchState(store, { ...IDLE, competitionId: request.competitionId, loading: true });
        run(request);
      },
      /** Forgets the findings and error, and ignores any read still in flight. */
      clear(): void {
        patchState(store, IDLE);
      },
    };
  }),
);
export type TermsStore = InstanceType<typeof TermsStore>;

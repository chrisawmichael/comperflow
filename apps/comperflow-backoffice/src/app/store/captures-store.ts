import { computed, inject } from '@angular/core';
import type { CaptureCounts, CaptureReport, CaptureStatus } from '@comperflow/shared-models';
import { apiErrorMessage } from '@comperflow/store-features';
import { patchState, signalStore, withComputed, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, EMPTY, pipe, switchMap, tap, type Observable } from 'rxjs';
import { BackofficeApiService } from '../services/backoffice-api.service';

export type CaptureFilter = CaptureStatus | 'all';

interface CapturesState {
  items: readonly CaptureReport[];
  total: number;
  counts: CaptureCounts;
  status: CaptureFilter;
  loading: boolean;
  error: string | null;
  notice: string | null;
  /** The capture a retry, clear or page-text request is running for. */
  busyId: string | null;
  /** Page text by capture id, present only for captures the admin asked to see. */
  pageText: Readonly<Record<string, string | null>>;
}

const NO_COUNTS: CaptureCounts = { pending: 0, processing: 0, done: 0, failed: 0 };

/** The capture spool report: what the extension sent, and what became of it. */
export const CapturesStore = signalStore(
  { providedIn: 'root' },
  withState<CapturesState>({
    items: [],
    total: 0,
    counts: NO_COUNTS,
    status: 'failed',
    loading: false,
    error: null,
    notice: null,
    busyId: null,
    pageText: {},
  }),
  withComputed((store) => ({
    failedCount: computed(() => store.counts().failed),
  })),
  withMethods((store) => {
    const api = inject(BackofficeApiService);

    const load = rxMethod<void>(
      pipe(
        tap(() => patchState(store, { loading: true, error: null })),
        switchMap(() =>
          api.captures({ status: store.status(), limit: 50 }).pipe(
            tap((response) =>
              patchState(store, {
                items: response.items,
                total: response.total,
                counts: response.counts,
                loading: false,
              }),
            ),
            catchError((error: unknown) => {
              patchState(store, { loading: false, error: apiErrorMessage(error) });
              return EMPTY;
            }),
          ),
        ),
      ),
    );

    const action = (call: (id: string) => Observable<unknown>, notice: string) =>
      rxMethod<string>(
        pipe(
          tap((id) => patchState(store, { busyId: id, error: null })),
          switchMap((id) =>
            call(id).pipe(
              tap(() => {
                patchState(store, { busyId: null, notice });
                load();
              }),
              catchError((error: unknown) => {
                patchState(store, { busyId: null, error: apiErrorMessage(error) });
                return EMPTY;
              }),
            ),
          ),
        ),
      );
    const retryRun = action((id) => api.retryCapture(id), 'Capture queued to run again.');
    const clearRun = action((id) => api.clearCapture(id), 'Capture cleared.');

    const pageRun = rxMethod<string>(
      pipe(
        tap((id) => patchState(store, { busyId: id, error: null })),
        switchMap((id) =>
          api.capturePage(id).pipe(
            tap((page) =>
              patchState(store, { busyId: null, pageText: { ...store.pageText(), [id]: page.pageText } }),
            ),
            catchError((error: unknown) => {
              patchState(store, { busyId: null, error: apiErrorMessage(error) });
              return EMPTY;
            }),
          ),
        ),
      ),
    );

    return {
      load(): void {
        load();
      },
      setStatus(status: CaptureFilter): void {
        patchState(store, { status });
        load();
      },
      retry(id: string): void {
        retryRun(id);
      },
      clear(id: string): void {
        clearRun(id);
      },
      /** Fetches the page text of one capture; it is never part of the list. */
      loadPage(id: string): void {
        pageRun(id);
      },
      /** Forgets the page text of one capture so it can be hidden again. */
      hidePage(id: string): void {
        const { [id]: _removed, ...rest } = store.pageText();
        patchState(store, { pageText: rest });
      },
      dismissNotice(): void {
        patchState(store, { notice: null });
      },
      dismissError(): void {
        patchState(store, { error: null });
      },
    };
  }),
);
export type CapturesStore = InstanceType<typeof CapturesStore>;

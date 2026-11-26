import { inject } from '@angular/core';
import type { DashboardStats } from '@comp-pulse/shared-models';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, catchError, pipe, switchMap, tap } from 'rxjs';
import { BackofficeApiService } from '../services/backoffice-api.service';

/** Header counts shared by the Review and Published screens. */
export const StatsStore = signalStore(
  { providedIn: 'root' },
  withState<{ stats: DashboardStats | null }>({ stats: null }),
  withMethods((store) => {
    const api = inject(BackofficeApiService);
    return {
      set(stats: DashboardStats): void {
        patchState(store, { stats });
      },
      /** Re-reads the counts; used by screens after they change listings. A failure keeps the old counts. */
      refresh: rxMethod<void>(
        pipe(
          switchMap(() =>
            api.stats().pipe(
              tap((stats) => patchState(store, { stats })),
              catchError(() => EMPTY),
            ),
          ),
        ),
      ),
    };
  }),
);
export type StatsStore = InstanceType<typeof StatsStore>;

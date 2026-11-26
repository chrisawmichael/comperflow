import { Signal, computed, inject } from '@angular/core';
import type { Competition, ReviewAction } from '@comp-pulse/shared-models';
import { patchState, signalStoreFeature, type, withComputed, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { apiErrorMessage } from '@comp-pulse/store-features';
import { catchError, concatMap, from, map, of, pipe, switchMap, tap, toArray } from 'rxjs';
import { BackofficeApiService } from '../../services/backoffice-api.service';
import { actionLabel, availableActions, type ReviewQueueFilter } from '../../models/review';

/** Which listings are ticked for a bulk action. Always a subset of what is loaded. */
export function withBulkSelection(config: {
  visibleQueue: Signal<readonly Competition[]>;
  queueFilter: Signal<ReviewQueueFilter>;
}) {
  const { visibleQueue, queueFilter } = config;
  return signalStoreFeature(
    withState<{ checkedIds: ReadonlySet<string>; bulkRunning: boolean }>({ checkedIds: new Set<string>(), bulkRunning: false }),
    withComputed(({ checkedIds }) => {
      const checkedVisible = computed(() => visibleQueue().filter((item) => checkedIds().has(item.id)));
      return {
        checkedVisible,
        allVisibleChecked: computed(() => visibleQueue().length > 0 && checkedVisible().length === visibleQueue().length),
        /** Actions that make sense for every listing on the current tab. */
        bulkActions: computed<readonly ReviewAction[]>(() => {
          const filter = queueFilter();
          return filter === 'all' ? [] : availableActions(filter);
        }),
      };
    }),
    withMethods((store) => ({
      toggleChecked(competitionId: string): void {
        const next = new Set(store.checkedIds());
        if (!next.delete(competitionId)) {
          next.add(competitionId);
        }
        patchState(store, { checkedIds: next });
      },
      /** Ticks every listing the filter currently shows, or clears them when all are ticked. */
      toggleAllVisible(): void {
        patchState(store, {
          checkedIds: store.allVisibleChecked() ? new Set<string>() : new Set(visibleQueue().map((item) => item.id)),
        });
      },
      clearChecked(): void {
        patchState(store, { checkedIds: new Set<string>() });
      },
      /** Drops ticks for listings that are no longer loaded. */
      retainChecked(loaded: readonly Competition[]): void {
        patchState(store, {
          checkedIds: new Set([...store.checkedIds()].filter((id) => loaded.some((item) => item.id === id))),
        });
      },
    })),
  );
}

/**
 * Applies one action to every ticked listing, one request at a time. Approving
 * skips listings with no end date, because they cannot be published; the
 * notice says how many were skipped. `finished` runs once every request is done.
 */
export function withBulkReview(config: { targets: Signal<readonly Competition[]>; finished(): void }) {
  return signalStoreFeature(
    {
      state: type<{
        error: string | null;
        notice: string | null;
        saving: boolean;
        bulkRunning: boolean;
        checkedIds: ReadonlySet<string>;
      }>(),
    },
    withMethods((store) => {
      const api = inject(BackofficeApiService);
      type Result = { ok: true; title: string } | { ok: false; title: string; message: string };
      const run = rxMethod<{ action: ReviewAction; runnable: readonly Competition[]; skipped: number }>(
        pipe(
          switchMap(({ action, runnable, skipped }) =>
            from(runnable).pipe(
              concatMap((item) =>
                api.review({ competitionId: item.id, action }).pipe(
                  map((): Result => ({ ok: true, title: item.title })),
                  catchError((error: unknown) =>
                    of<Result>({ ok: false, title: item.title, message: apiErrorMessage(error) }),
                  ),
                ),
              ),
              toArray(),
              tap((results) => {
                const done = results.filter((result) => result.ok).length;
                const failures = results.filter((result) => !result.ok);
                const parts = [`${actionLabel(action)}: ${done} listing${done === 1 ? '' : 's'}`];
                if (skipped > 0) {
                  parts.push(`${skipped} skipped (no end date)`);
                }
                patchState(store, { notice: `${parts.join(', ')}.` });
                const first = failures[0];
                if (first && !first.ok) {
                  patchState(store, { error: `${failures.length} failed. “${first.title}”: ${first.message}` });
                }
                patchState(store, { bulkRunning: false, checkedIds: new Set<string>() });
                config.finished();
              }),
            ),
          ),
        ),
      );
      return {
        submitBulk(action: ReviewAction): void {
          const targets = config.targets();
          if (store.bulkRunning() || store.saving() || targets.length === 0) {
            return;
          }
          const runnable = action === 'approve' ? targets.filter((item) => item.endDate) : targets;
          if (runnable.length === 0) {
            patchState(store, {
              error: `None of the ${targets.length} selected listings has an end date, so none can be published.`,
            });
            return;
          }
          patchState(store, { bulkRunning: true, error: null, notice: null });
          run({ action, runnable, skipped: targets.length - runnable.length });
        },
      };
    }),
  );
}

import { inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { computed } from '@angular/core';
import type {
  Competition,
  CompetitionCapturePage,
  CompetitionChannel,
  CompetitionForum,
  ReviewAction,
} from '@comperflow/shared-models';
import { apiErrorMessage, withMessages } from '@comperflow/store-features';
import { patchState, signalStore, withComputed, withFeature, withMethods, withProps, withState } from '@ngrx/signals';
import { removeEntity, setAllEntities, withEntities } from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, catchError, forkJoin, of, pipe, switchMap, tap } from 'rxjs';
import {
  actionLabel,
  availableActions,
  capturedFromRows,
  type CapturedFromRow,
  detailIssue,
  draftFromCompetition,
  overridesFromDraft,
  publishIssue as validatePublish,
  type ReviewDraft,
  type ReviewQueueFilter,
} from '../models/review';
import { BackofficeApiService } from '../services/backoffice-api.service';
import { filterQueue } from '../signals/queue-view';
import { withBulkReview, withBulkSelection } from './features/bulk-selection';
import { withCompetitionDelete } from './features/with-competition-delete';
import { withCompetitionDraftEditing } from './features/with-competition-draft-editing';
import { LabelSuggestionsStore } from './label-suggestions-store';
import { StatsStore } from './stats-store';

/** State for the Review screen: the queue, the selected listing's draft, and bulk actions. */
export const ReviewStore = signalStore(
  { providedIn: 'root' },
  withEntities<Competition>(),
  withState<{ queueFilter: ReviewQueueFilter; search: string; loading: boolean }>({
    queueFilter: 'pending',
    search: '',
    loading: false,
  }),
  withProps(() => ({ stats: inject(StatsStore).stats })),
  withComputed(({ entities, search }) => ({
    visibleQueue: computed(() => filterQueue(entities(), search())),
  })),
  withMessages(),
  // Only a live listing must stay publishable; a pending one may be saved incomplete, but typed values must be valid.
  withCompetitionDraftEditing({ validate: (item, draft) => (item.status === 'live' ? validatePublish(draft) : detailIssue(draft)) }),
  /** Detail for the selected listing. Loads when selectedId changes and is idle when nothing is selected. */
  withProps(({ selectedId }) => {
    const api = inject(BackofficeApiService);
    return {
      _detail: rxResource({
        params: () => selectedId() ?? undefined,
        stream: ({ params }) => api.competitionDetail(params).pipe(catchError(() => of(null))),
      }),
      _capturePages: rxResource({
        params: () => selectedId() ?? undefined,
        stream: ({ params }) => api.competitionCaptures(params).pipe(catchError(() => of(null))),
      }),
    };
  }),
  withComputed(({ _detail, _capturePages, selected, draft }) => ({
    channels: computed<readonly CompetitionChannel[]>(() => _detail.value()?.channels ?? []),
    /** Forum threads the selected listing was captured from. */
    forums: computed<readonly CompetitionForum[]>(() => _detail.value()?.forums ?? []),
    /** Pages the selected listing was captured from, taken from the tab by capture-api (no model involved). */
    capturePages: computed<readonly CompetitionCapturePage[]>(() => _capturePages.value()?.items ?? []),
    /** Capture pages and forum links merged: one row per page, see capturedFromRows. */
    capturedFrom: computed<readonly CapturedFromRow[]>(() =>
      capturedFromRows(_capturePages.value()?.items ?? [], _detail.value()?.forums ?? []),
    ),
    loadingChannels: computed(() => _detail.isLoading()),
    actions: computed<readonly ReviewAction[]>(() => {
      const status = selected()?.status;
      return status ? availableActions(status) : [];
    }),
    publishIssue: computed(() => validatePublish(draft())),
    detailIssue: computed(() => detailIssue(draft())),
  })),
  withFeature(({ visibleQueue, queueFilter }) => withBulkSelection({ visibleQueue, queueFilter })),
  withMethods((store) => {
    const api = inject(BackofficeApiService);
    const statsStore = inject(StatsStore);
    const labelSuggestionsStore = inject(LabelSuggestionsStore);
    /** After a review action, the listing to open next once the queue reloads. */
    let advanceTo: string | null = null;

    const fetchQueue = rxMethod<void>(
      pipe(
        switchMap(() =>
          forkJoin({
            queue: api.reviewQueue({ status: store.queueFilter(), limit: 100 }),
            stats: api.stats(),
            // The panel is advisory: a failed request must not fail the queue load.
            suggestions: api.labelSuggestions().pipe(catchError(() => of({ items: [] }))),
          }).pipe(
            tap(({ queue, stats, suggestions }) => {
              patchState(store, setAllEntities(queue.items), { loading: false });
              statsStore.set(stats);
              labelSuggestionsStore.set(suggestions.items);
              store.retainChecked(queue.items);
              const current = store.selectedId();
              const target = advanceTo;
              advanceTo = null;
              if (!current || !queue.items.some((item) => item.id === current)) {
                store.closeDraft();
                const next = queue.items.find((item) => item.id === target) ?? queue.items[0];
                if (next) {
                  store.openDraft(next.id);
                }
              }
            }),
            catchError((error: unknown) => {
              patchState(store, { loading: false, error: apiErrorMessage(error) });
              return EMPTY;
            }),
          ),
        ),
      ),
    );

    const load = (): void => {
      if (store.loading()) {
        return;
      }
      patchState(store, { loading: true, error: null });
      fetchQueue();
    };

    const runReview = rxMethod<{
      competition: Competition;
      action: ReviewAction;
      draft: ReviewDraft;
      next: string | null;
    }>(
      pipe(
        switchMap(({ competition, action, draft, next }) =>
          api.review({ competitionId: competition.id, action, overrides: overridesFromDraft(draft) }).pipe(
            tap((response) => {
              patchState(store, {
                saving: false,
                notice: `${actionLabel(action)} · “${response.competition.title}” is now ${response.competition.status}.`,
              });
              finishRemoval(next);
            }),
            catchError((error: unknown) => {
              patchState(store, { saving: false, error: apiErrorMessage(error) });
              return EMPTY;
            }),
          ),
        ),
      ),
    );

    /** The listing below this one in the visible queue, or the one above when it is last. */
    const neighbourOf = (competitionId: string): string | null => {
      const items = store.visibleQueue();
      const index = items.findIndex((item) => item.id === competitionId);
      if (index === -1) {
        return null;
      }
      return items[index + 1]?.id ?? items[index - 1]?.id ?? null;
    };

    /** The selected listing left the queue: open `next` once the queue reloads. */
    const finishRemoval = (next: string | null): void => {
      advanceTo = next;
      store.closeDraft();
      load();
    };
    const submit = (action: ReviewAction): void => {
      const competition = store.selected();
      const draft = store.draft();
      if (!competition || !draft || store.saving()) {
        return;
      }
      if (action === 'approve') {
        const issue = validatePublish(draft);
        if (issue) {
          patchState(store, { error: issue });
          return;
        }
      }
      patchState(store, { saving: true, error: null, notice: null });
      runReview({ competition, action, draft, next: neighbourOf(competition.id) });
    };

    return {
      load,
      neighbourOf,
      finishRemoval,
      refresh: load,
      submit,
      setQueueFilter(filter: ReviewQueueFilter): void {
        if (store.queueFilter() === filter) {
          return;
        }
        patchState(store, { queueFilter: filter, search: '' });
        store.clearChecked();
        store.closeDraft();
        load();
      },
      setSearch(value: string): void {
        patchState(store, { search: value });
      },
      select(competitionId: string): void {
        store.openDraft(competitionId);
      },
      /** Saves the draft and keeps the listing in its current status. */
      saveEdits(): void {
        store.saveDraft();
      },
    };
  }),
  withFeature((store) =>
    withCompetitionDelete({
      selected: store.selected,
      neighbourOf: store.neighbourOf,
      removed: (response, next) => {
        patchState(store, removeEntity(response.id));
        store.finishRemoval(next);
      },
    }),
  ),
  withMethods((store) => ({
    /** Keyboard approve / reject: only for a pending listing, and only when the action is allowed. */
    shortcut(action: 'approve' | 'reject'): boolean {
      const selected = store.selected();
      if (!selected || selected.status !== 'pending' || store.saving() || store.confirmingDelete() || store.deleting() || !store.actions().includes(action)) {
        return false;
      }
      store.submit(action);
      return true;
    },
  })),
  withFeature((store) =>
    withBulkReview({
      targets: store.checkedVisible,
      finished: () => {
        store.closeDraft();
        store.load();
      },
    }),
  ),
);
export type ReviewStore = InstanceType<typeof ReviewStore>;

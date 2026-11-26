import { computed, inject } from '@angular/core';
import type { Competition } from '@comp-pulse/shared-models';
import { apiErrorMessage, withDraftEditing, withMessages } from '@comp-pulse/store-features';
import { patchState, signalStore, withComputed, withFeature, withMethods, withState } from '@ngrx/signals';
import { removeEntity, setAllEntities, updateEntity, withEntities } from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, catchError, map, pipe, switchMap, tap } from 'rxjs';
import { draftFromCompetition, overridesFromDraft, publishIssue, type ReviewDraft } from '../models/review';
import { BackofficeApiService } from '../services/backoffice-api.service';
import { filterQueue } from '../signals/queue-view';
import { StatsStore } from './stats-store';

/** State for the Published screen: live listings, in-place edits and deletion. */
export const PublishedStore = signalStore(
  { providedIn: 'root' },
  withEntities<Competition>(),
  withState<{ total: number; search: string; confirmingDelete: boolean; loading: boolean; deleting: boolean }>({
    total: 0,
    search: '',
    confirmingDelete: false,
    loading: false,
    deleting: false,
  }),
  withComputed(({ entities, search }) => ({
    items: entities,
    visible: computed(() => filterQueue(entities(), search())),
  })),
  withMessages(),
  withFeature((store) => {
    const api = inject(BackofficeApiService);
    return withDraftEditing<Competition, ReviewDraft>({
      items: store.items,
      applySaved: (saved) => patchState(store, updateEntity({ id: saved.id, changes: saved })),
      toDraft: draftFromCompetition,
      validate: (_item, draft) => publishIssue(draft),
      save: (item, draft) =>
        api
          .review({ competitionId: item.id, action: 'save', overrides: overridesFromDraft(draft) })
          .pipe(map((response) => response.competition)),
    });
  }),
  withComputed(({ draft }) => ({
    issue: computed(() => publishIssue(draft())),
  })),
  withMethods((store) => {
    const api = inject(BackofficeApiService);
    const statsStore = inject(StatsStore);

    const clearSelection = (): void => {
      store.closeDraft();
      patchState(store, { confirmingDelete: false });
    };

    const fetchLive = rxMethod<void>(
      pipe(
        switchMap(() =>
          api.reviewQueue({ status: 'live', limit: 200 }).pipe(
            tap((response) => {
              patchState(store, setAllEntities(response.items), { total: response.total, loading: false });
              const current = store.selectedId();
              if (current && !response.items.some((item) => item.id === current)) {
                clearSelection();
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

    const deleteListing = rxMethod<Competition>(
      pipe(
        switchMap((competition) =>
          api.deleteCompetition({ competitionId: competition.id }).pipe(
            tap((response) => {
              patchState(store, removeEntity(response.id), {
                deleting: false,
                total: Math.max(0, store.total() - 1),
                notice: `Deleted “${response.title}”.`,
              });
              clearSelection();
              statsStore.refresh();
            }),
            catchError((error: unknown) => {
              patchState(store, { deleting: false, confirmingDelete: false, error: apiErrorMessage(error) });
              return EMPTY;
            }),
          ),
        ),
      ),
    );

    return {
      load(): void {
        if (store.loading()) {
          return;
        }
        patchState(store, { loading: true, error: null });
        fetchLive();
      },
      setSearch(value: string): void {
        patchState(store, { search: value });
      },
      select(competitionId: string): void {
        if (!store.items().some((item) => item.id === competitionId)) {
          return;
        }
        store.openDraft(competitionId);
        patchState(store, { confirmingDelete: false });
      },
      closeEditor: clearSelection,
      /** Saves the edits and leaves the listing live. */
      save(): void {
        store.saveDraft();
      },
      requestDelete(): void {
        if (store.selected()) {
          patchState(store, { confirmingDelete: true });
        }
      },
      cancelDelete(): void {
        patchState(store, { confirmingDelete: false });
      },
      /** Permanently deletes the selected listing. Only runs after requestDelete(). */
      confirmDelete(): void {
        const competition = store.selected();
        if (!competition || !store.confirmingDelete() || store.deleting()) {
          return;
        }
        patchState(store, { deleting: true, error: null, notice: null });
        deleteListing(competition);
      },
    };
  }),
);
export type PublishedStore = InstanceType<typeof PublishedStore>;

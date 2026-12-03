import { computed, effect, inject } from '@angular/core';
import { AuthStore } from '@comperflow/auth';
import { patchState, signalStore, withComputed, withHooks, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, filter, mergeMap, of, pipe, switchMap, tap } from 'rxjs';
import {
  DEFAULT_SORT_DIRECTION,
  COMPETITION_LABELS,
  MAX_LIST_LIMIT,
  nextTrackingState,
  summarizeTracking,
  type Competition,
  type CompetitionSort,
  type SortDirection,
  type TrackingState,
} from '@comperflow/shared-models';
import { CompetitionApiService } from '../services/competition-api.service';
import { withTrackingState } from '../signals/tracking-update';
import {
  filterCompetitions,
  formatRelativeTime,
  nextChipState,
  routeValues,
  type ChipFilter,
  type ChipGesture,
  type ChipState,
  type TrackingFilter,
  type ViewMode,
} from '../models/view';

const VIEW_MODE_KEY = 'comperflow:view-mode';

export type ChipKind = 'labels' | 'routes';

export interface ChipOption {
  readonly value: string;
  readonly label: string;
  readonly count: number;
  readonly state: ChipState | null;
}

function readStoredViewMode(): ViewMode {
  try {
    return globalThis.localStorage?.getItem(VIEW_MODE_KEY) === 'tiles' ? 'tiles' : 'table';
  } catch {
    return 'table';
  }
}

interface CompetitionState {
  /** Private by convention: read through `competitions`, `counts` and the option computeds. */
  _catalogue: readonly Competition[];
  /** Counts `load()` and `refresh()` calls. Zero means no page has asked for the list yet. */
  loadTick: number;
  loading: boolean;
  error: string | null;
  lastSyncedAt: Date | null;
  search: string;
  /** Prize type chips (label slugs). */
  labelChips: ChipFilter;
  /** Entry route chips (competition type slugs). */
  routeChips: ChipFilter;
  trackingFilter: TrackingFilter;
  sort: CompetitionSort;
  sortDirection: SortDirection;
  viewMode: ViewMode;
}

interface TrackingChange {
  readonly competitionId: string;
  readonly next: TrackingState;
  readonly previous: TrackingState;
}

export const CompetitionStore = signalStore(
  { providedIn: 'root' },
  withState<CompetitionState>(() => ({
    _catalogue: [],
    loadTick: 0,
    loading: false,
    error: null,
    lastSyncedAt: null,
    search: '',
    labelChips: new Map(),
    routeChips: new Map(),
    trackingFilter: 'all',
    sort: 'ending-soon',
    sortDirection: DEFAULT_SORT_DIRECTION['ending-soon'],
    viewMode: readStoredViewMode(),
  })),
  withComputed((store) => ({
    counts: computed(() => summarizeTracking(store._catalogue())),
    /** Filtered view of the catalogue. The order is whatever the API returned for the current sort. */
    competitions: computed(() =>
      filterCompetitions(store._catalogue(), {
        search: store.search(),
        labels: store.labelChips(),
        routes: store.routeChips(),
        tracking: store.trackingFilter(),
      }),
    ),
    activeFilterCount: computed(() => {
      let count = 0;
      if (store.search().trim()) count += 1;
      count += store.labelChips().size + store.routeChips().size;
      if (store.trackingFilter() !== 'all') count += 1;
      return count;
    }),
    /** Prize types present in the catalogue, plus any chip still set. Counts ignore the chip filters. */
    labelOptions: computed<readonly ChipOption[]>(() => {
      const counts = new Map<string, number>();
      for (const competition of store._catalogue()) {
        for (const label of competition.labels) {
          counts.set(label.slug, (counts.get(label.slug) ?? 0) + 1);
        }
      }
      const chips = store.labelChips();
      return COMPETITION_LABELS.filter((option) => counts.has(option.value) || chips.has(option.value)).map(
        (option) => ({
          value: option.value,
          label: option.label,
          count: counts.get(option.value) ?? 0,
          state: chips.get(option.value) ?? null,
        }),
      );
    }),
    /** Entry routes present in the catalogue, by name. */
    routeOptions: computed<readonly ChipOption[]>(() => {
      const found = new Map<string, { label: string; count: number }>();
      for (const competition of store._catalogue()) {
        const [slug] = routeValues(competition);
        if (!slug) {
          continue;
        }
        const entry = found.get(slug) ?? {
          label: competition.competitionTypeName ?? slug,
          count: 0,
        };
        found.set(slug, { ...entry, count: entry.count + 1 });
      }
      const chips = store.routeChips();
      for (const slug of chips.keys()) {
        if (!found.has(slug)) {
          found.set(slug, { label: slug, count: 0 });
        }
      }
      return [...found.entries()]
        .map(([value, entry]) => ({
          value,
          ...entry,
          state: chips.get(value) ?? null,
        }))
        .sort((a, b) => a.label.localeCompare(b.label, 'en-GB'));
    }),
    hasCompetitions: computed(() => store._catalogue().length > 0),
    syncLabel: computed(() => formatRelativeTime(store.lastSyncedAt())),
  })),
  withMethods((store) => {
    const api = inject(CompetitionApiService);
    const auth = inject(AuthStore);
    // The user id is part of the request so a sign-in or sign-out reloads the list. It is not sent to the API.
    // Nothing is requested until a page has called load() and the stored session has been applied.
    const request = computed(() =>
      store.loadTick() > 0 && auth.ready()
        ? {
            userId: auth.userId(),
            sort: store.sort(),
            sortDirection: store.sortDirection(),
            tick: store.loadTick(),
          }
        : null,
    );
    // switchMap: a newer request supersedes one still in flight, so a quick second sort change wins.
    const fetch = rxMethod<ReturnType<typeof request>>(
      pipe(
        filter((value) => value !== null),
        tap(() => patchState(store, { loading: true, error: null })),
        switchMap(({ sort, sortDirection }) =>
          api.listCompetitions({ sort, sortDirection, limit: MAX_LIST_LIMIT }).pipe(
            tap((response) =>
              patchState(store, {
                _catalogue: response.items,
                lastSyncedAt: new Date(),
                loading: false,
              }),
            ),
            catchError(() => {
              patchState(store, {
                error: 'Could not reach the competition service. Check that the API and database are running.',
                loading: false,
              });
              return of(undefined);
            }),
          ),
        ),
      ),
    );
    fetch(request);
    const sendTracking = rxMethod<TrackingChange>(
      mergeMap(({ competitionId, next, previous }) =>
        api.setTracking({ competitionId, state: next }).pipe(
          tap((response) =>
            patchState(store, (state) => ({
              _catalogue: withTrackingState(state._catalogue, response.competitionId, response.state),
            })),
          ),
          catchError(() => {
            patchState(store, (state) => ({
              _catalogue: withTrackingState(state._catalogue, competitionId, previous),
              error: 'That tracking change could not be saved. Your previous state has been restored.',
            }));
            return of(undefined);
          }),
        ),
      ),
    );

    /** Sets one state directly (keyboard E / I / U). Optimistic, reverted if the API rejects it. */
    const setTracking = (competitionId: string, next: TrackingState): boolean => {
      if (!auth.isAuthenticated()) {
        // Tracking needs an account. Nothing changes and no request is made.
        return false;
      }
      const current = store._catalogue().find((competition) => competition.id === competitionId);
      if (!current || current.trackingState === next) {
        return true;
      }
      const previous: TrackingState = current.trackingState;
      patchState(store, (state) => ({
        _catalogue: withTrackingState(state._catalogue, competitionId, next),
      }));
      sendTracking({ competitionId, next, previous });
      return true;
    };

    const load = (): void => {
      patchState(store, (state) => ({ loadTick: state.loadTick + 1 }));
    };

    const toggleSortDirection = (): void => {
      const sortDirection: SortDirection = store.sortDirection() === 'asc' ? 'desc' : 'asc';
      patchState(store, { sortDirection });
    };

    const setSort = (value: CompetitionSort): void => {
      patchState(store, {
        sort: value,
        sortDirection: DEFAULT_SORT_DIRECTION[value],
      });
    };
    return {
      load,
      refresh: load,
      setSearch(value: string): void {
        patchState(store, { search: value });
      },
      toggleChip(kind: ChipKind, value: string, gesture: ChipGesture): void {
        const key = kind === 'labels' ? 'labelChips' : 'routeChips';
        const chips = store[key]();
        const next = new Map(chips);
        const state = nextChipState(chips.get(value), gesture);
        if (state) {
          next.set(value, state);
        } else {
          next.delete(value);
        }
        patchState(store, { [key]: next });
      },
      setTrackingFilter(value: TrackingFilter): void {
        patchState(store, { trackingFilter: value });
      },
      setSort,
      toggleSortDirection,
      /** Column-header behaviour: a new column starts in its default direction, the same column flips. */
      sortBy(sort: CompetitionSort): void {
        if (store.sort() === sort) {
          toggleSortDirection();
        } else {
          setSort(sort);
        }
      },
      setViewMode(mode: ViewMode): void {
        patchState(store, { viewMode: mode });
      },
      clearChips(): void {
        patchState(store, { labelChips: new Map(), routeChips: new Map() });
      },
      clearFilters(): void {
        patchState(store, {
          search: '',
          labelChips: new Map(),
          routeChips: new Map(),
          trackingFilter: 'all',
        });
      },
      dismissError(): void {
        patchState(store, { error: null });
      },
      /**
       * Cycles Neutral → Entered → Ignored → Neutral, updating the signal
       * optimistically and reverting if the API rejects the change.
       */
      toggleTracking(competitionId: string): boolean {
        const current = store._catalogue().find((competition) => competition.id === competitionId);
        return current ? setTracking(competitionId, nextTrackingState(current.trackingState)) : true;
      },
      setTracking,
    };
  }),
  withHooks({
    onInit(store) {
      effect(() => {
        try {
          globalThis.localStorage?.setItem(VIEW_MODE_KEY, store.viewMode());
        } catch {
          // Private browsing or a quarantined storage partition — preference is optional.
        }
      });
    },
  }),
);

export type CompetitionStore = InstanceType<typeof CompetitionStore>;

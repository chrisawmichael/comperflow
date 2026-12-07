import { computed, effect, inject, Injector } from '@angular/core';
import { AuthStore } from '@comperflow/auth';
import { patchState, signalStore, withComputed, withHooks, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, debounce, distinctUntilChanged, filter, mergeMap, of, pipe, switchMap, tap, timer } from 'rxjs';
import {
  DEFAULT_SORT_DIRECTION,
  COMPETITION_LABELS,
  COMPETITION_TYPE_OPTIONS,
  MAX_LIST_LIMIT,
  nextTrackingState,
  type Competition,
  type CompetitionsSummaryRequest,
  type CompetitionsSummaryResponse,
  type CompetitionSort,
  type LabelFacet,
  type RouteFacet,
  type SortDirection,
  type TrackingCounts,
  type TrackingState,
} from '@comperflow/shared-models';
import { crossFadeResults } from '../results-cross-fade';
import { CompetitionApiService } from '../services/competition-api.service';
import { withReplacedCompetition } from '../signals/tracking-update';
import {
  formatRelativeTime,
  nextChipState,
  type ChipFilter,
  type ChipGesture,
  type ChipState,
  type TrackingFilter,
  type ViewMode,
} from '../models/view';

const VIEW_MODE_KEY = 'comperflow:view-mode';
/** Typing waits longer than a click. A flush (Enter, blur, Refresh) sends at once. */
const SEARCH_DEBOUNCE_MS = 250;
const FILTER_DEBOUNCE_MS = 150;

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

/** The slugs a chip row currently includes or excludes. */
function chipValues(chips: ChipFilter, state: ChipState): string[] {
  return [...chips].filter(([, value]) => value === state).map(([value]) => value);
}

/** A chip's display name. Every entry route in the catalogue has one. */
function typeLabel(slug: string): string {
  return (COMPETITION_TYPE_OPTIONS as Record<string, string>)[slug] ?? slug;
}

interface CompetitionState {
  /** Private by convention: the rows the API returned, read through `competitions`. */
  _catalogue: readonly Competition[];
  /** How many listings match the current filters, from the API's `total`. */
  total: number;
  /** The tracking tab totals, from the API's `counts`. */
  counts: TrackingCounts;
  /** Total stated prize value of the Entered listings, from the API's `enteredValue`. */
  enteredValue: number;
  /** Prize-type counts across the matching listings, from the API's `labelFacets`. */
  labelFacets: readonly LabelFacet[];
  /** Entry-route counts across the matching listings, from the API's `routeFacets`. */
  routeFacets: readonly RouteFacet[];
  /** Counts `load()` and `refresh()` calls. Zero means no page has asked for the list yet. */
  loadTick: number;
  /** Bumped by `flushFilters()` so Enter or blur sends the pending filter without waiting. */
  flushTick: number;
  /** Listings with a tracking change in flight. Their control is off until the server answers. */
  trackingPending: readonly string[];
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
}
/** Shown when a change was saved but the totals behind it could not be refreshed. */
const SUMMARY_FAILED_MESSAGE =
  'Your tracking change was saved, but the totals could not be refreshed. Use Refresh to update them.';

export const CompetitionStore = signalStore(
  { providedIn: 'root' },
  withState<CompetitionState>(() => ({
    _catalogue: [],
    total: 0,
    counts: { all: 0, neutral: 0, entered: 0, ignored: 0 },
    enteredValue: 0,
    labelFacets: [],
    routeFacets: [],
    loadTick: 0,
    flushTick: 0,
    trackingPending: [],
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
    /** The rows the API returned for the current filters, in the order it returned them. */
    competitions: computed(() => store._catalogue()),
    activeFilterCount: computed(() => {
      let count = 0;
      if (store.search().trim()) count += 1;
      count += store.labelChips().size + store.routeChips().size;
      if (store.trackingFilter() !== 'all') count += 1;
      return count;
    }),
    /** Prize type chips: the server's facet counts, plus any chip that is still set. */
    labelOptions: computed<readonly ChipOption[]>(() => {
      const counts = new Map(store.labelFacets().map((facet) => [facet.label, facet.count]));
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
    /** Entry route chips: the server's facet counts, plus any chip that is still set. */
    routeOptions: computed<readonly ChipOption[]>(() => {
      const counts = new Map(store.routeFacets().map((facet) => [facet.competitionType, facet.count]));
      const chips = store.routeChips();
      for (const slug of chips.keys()) {
        if (!counts.has(slug)) {
          counts.set(slug, 0);
        }
      }
      return [...counts]
        .map(([value, count]) => ({
          value,
          label: typeLabel(value),
          count,
          state: chips.get(value) ?? null,
        }))
        .sort((a, b) => a.label.localeCompare(b.label, 'en-GB'));
    }),
    /**
     * Whether the directory has any live listing at all. With a filter set, an
     * empty page means nothing matched, not that the directory is empty.
     */
    hasCompetitions: computed(() => {
      const filtered =
        store.search().trim() !== '' ||
        store.labelChips().size + store.routeChips().size > 0 ||
        store.trackingFilter() !== 'all';
      return filtered || store.total() > 0;
    }),
    syncLabel: computed(() => formatRelativeTime(store.lastSyncedAt())),
  })),
  withMethods((store) => {
    const api = inject(CompetitionApiService);
    const auth = inject(AuthStore);
    const injector = inject(Injector);
    // The user id is part of the request so a sign-in or sign-out reloads the list. It is not sent to the API.
    // Nothing is requested until a page has called load() and the stored session has been applied.
    // Every filter is part of the request: the API filters, sorts and pages.
    const request = computed(() =>
      store.loadTick() > 0 && auth.ready()
        ? {
            userId: auth.userId(),
            search: store.search(),
            labels: chipValues(store.labelChips(), 'include'),
            excludeLabels: chipValues(store.labelChips(), 'exclude'),
            competitionTypes: chipValues(store.routeChips(), 'include'),
            excludeCompetitionTypes: chipValues(store.routeChips(), 'exclude'),
            trackingState: store.trackingFilter(),
            sort: store.sort(),
            sortDirection: store.sortDirection(),
            tick: store.loadTick(),
            flushTick: store.flushTick(),
          }
        : null,
    );
    type ListRequest = NonNullable<ReturnType<typeof request>>;
    /** Everything that changes the rows, so a flush with nothing new asks nothing. */
    const filterKey = (value: ListRequest): string =>
      JSON.stringify([
        value.userId,
        value.search,
        value.labels,
        value.excludeLabels,
        value.competitionTypes,
        value.excludeCompetitionTypes,
        value.trackingState,
        value.sort,
        value.sortDirection,
      ]);
    let previousRequest: ListRequest | null = null;
    /** 0 sends at once; otherwise the wait a newer change may replace. */
    const waitFor = (value: ListRequest): number => {
      const previous = previousRequest;
      previousRequest = value;
      if (previous === null || value.tick !== previous.tick || value.flushTick !== previous.flushTick) {
        return 0;
      }
      return value.search !== previous.search ? SEARCH_DEBOUNCE_MS : FILTER_DEBOUNCE_MS;
    };
    // debounce: a burst of typing or chip clicks becomes one request. switchMap: a newer
    // filter supersedes one still in flight, so its response never overwrites a newer one.
    const fetch = rxMethod<ReturnType<typeof request>>(
      pipe(
        filter((value) => value !== null),
        debounce((value) => {
          const wait = waitFor(value);
          return wait === 0 ? of(null) : timer(wait);
        }),
        // A blur sends the filters already on screen; do not ask for them twice.
        distinctUntilChanged((a, b) => a.tick === b.tick && filterKey(a) === filterKey(b)),
        tap(() => patchState(store, { loading: true, error: null })),
        switchMap(({ tick: _tick, userId: _userId, ...filters }) =>
          api.listCompetitions({ ...filters, limit: MAX_LIST_LIMIT }).pipe(
            // The results cross-fade into the new filter's listings rather than snapping.
            tap((response) =>
              crossFadeResults(
                () =>
                  patchState(store, {
                    _catalogue: response.items,
                    total: response.total,
                    counts: response.counts,
                    // An API older than migration 30 sends no enteredValue: show £0, not £NaN.
                    enteredValue: response.enteredValue ?? 0,
                    labelFacets: response.labelFacets,
                    routeFacets: response.routeFacets,
                    lastSyncedAt: new Date(),
                    loading: false,
                  }),
                injector,
              ),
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
    /** The filters the list was last asked for, without sort or paging: what a summary needs. */
    const summaryFilters = (): CompetitionsSummaryRequest => ({
      search: store.search(),
      labels: chipValues(store.labelChips(), 'include'),
      excludeLabels: chipValues(store.labelChips(), 'exclude'),
      competitionTypes: chipValues(store.routeChips(), 'include'),
      excludeCompetitionTypes: chipValues(store.routeChips(), 'exclude'),
      trackingState: store.trackingFilter(),
    });
    const applySummary = (summary: CompetitionsSummaryResponse): void => {
      patchState(store, {
        total: summary.total,
        counts: summary.counts,
        enteredValue: summary.enteredValue ?? 0,
        labelFacets: summary.labelFacets,
        routeFacets: summary.routeFacets,
      });
    };
    // switchMap: the newest summary wins. A summary for filters that have since changed is
    // dropped, because the list request for the new filters carries its own totals.
    const refreshSummary = rxMethod<CompetitionsSummaryRequest>(
      switchMap((filters) =>
        api.competitionsSummary(filters).pipe(
          tap((summary) => {
            if (JSON.stringify(filters) === JSON.stringify(summaryFilters())) {
              applySummary(summary);
            }
          }),
          // The change itself is already confirmed and shown. Keep the old totals and say so.
          catchError(() => {
            patchState(store, { error: SUMMARY_FAILED_MESSAGE });
            return of(undefined);
          }),
        ),
      ),
    );
    const settleTracking = (competitionId: string): void => {
      patchState(store, (state) => ({
        trackingPending: state.trackingPending.filter((id) => id !== competitionId),
      }));
    };
    // The server is the source of truth: nothing in the store changes until it answers.
    // mergeMap: changes to different listings may be in flight together; one listing
    // cannot have two, because its control is off and setTracking refuses a second.
    const sendTracking = rxMethod<TrackingChange>(
      mergeMap(({ competitionId, next }) =>
        api.setTracking({ competitionId, state: next }).pipe(
          tap((competition) => {
            const tab = store.trackingFilter();
            patchState(store, (state) => ({
              _catalogue: withReplacedCompetition(
                state._catalogue,
                competition,
                tab === 'all' || competition.trackingState === tab,
              ),
            }));
            settleTracking(competitionId);
            // Totals, tab counts and facets are the server's answer. Ask for those only; the list stays.
            refreshSummary(summaryFilters());
          }),
          catchError(() => {
            settleTracking(competitionId);
            patchState(store, {
              error: 'That tracking change could not be saved. Your previous state has been restored.',
            });
            return of(undefined);
          }),
        ),
      ),
    );
    /** Sets one state directly (keyboard E / I / U). Nothing changes until the server confirms it. */
    const setTracking = (competitionId: string, next: TrackingState): boolean => {
      if (!auth.isAuthenticated()) {
        // Tracking needs an account. Nothing changes and no request is made.
        return false;
      }
      const current = store._catalogue().find((competition) => competition.id === competitionId);
      if (!current || current.trackingState === next || store.trackingPending().includes(competitionId)) {
        return true;
      }
      patchState(store, (state) => ({ trackingPending: [...state.trackingPending, competitionId] }));
      sendTracking({ competitionId, next });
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
      /** Sends the pending filter now: Enter in the search box, or leaving it. */
      flushFilters(): void {
        patchState(store, (state) => ({ flushTick: state.flushTick + 1 }));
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
       * Asks the server for the next state in Neutral → Entered → Ignored → Neutral.
       * The row changes only when the server's reply arrives.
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

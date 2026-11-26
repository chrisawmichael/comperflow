import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AuthService } from '@comp-pulse/auth';
import type { Subscription } from 'rxjs';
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
} from '@comp-pulse/shared-models';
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

const VIEW_MODE_KEY = 'comp-pulse:view-mode';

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

@Injectable({ providedIn: 'root' })
export class CompetitionStore {
  private readonly api = inject(CompetitionApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private readonly catalogue = signal<readonly Competition[]>([]);
  private request: Subscription | null = null;
  private loadSequence = 0;
  /** The user the current list was loaded for. Undefined until the first load starts. */
  private loadedFor: string | null | undefined;

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly lastSyncedAt = signal<Date | null>(null);

  readonly search = signal('');
  /** Prize type chips (label slugs). */
  readonly labelChips = signal<ChipFilter>(new Map());
  /** Entry route chips (competition type slugs). */
  readonly routeChips = signal<ChipFilter>(new Map());
  readonly trackingFilter = signal<TrackingFilter>('all');
  readonly sort = signal<CompetitionSort>('ending-soon');
  readonly sortDirection = signal<SortDirection>(DEFAULT_SORT_DIRECTION['ending-soon']);
  readonly viewMode = signal<ViewMode>(readStoredViewMode());

  readonly counts = computed(() => summarizeTracking(this.catalogue()));

  /** Filtered view of the catalogue. The order is whatever the API returned for the current sort. */
  readonly competitions = computed(() =>
    filterCompetitions(this.catalogue(), {
      search: this.search(),
      labels: this.labelChips(),
      routes: this.routeChips(),
      tracking: this.trackingFilter(),
    }),
  );

  readonly activeFilterCount = computed(() => {
    let count = 0;
    if (this.search().trim()) count += 1;
    count += this.labelChips().size + this.routeChips().size;
    if (this.trackingFilter() !== 'all') count += 1;
    return count;
  });

  /** Prize types present in the catalogue, plus any chip still set. Counts ignore the chip filters. */
  readonly labelOptions = computed<readonly ChipOption[]>(() => {
    const counts = new Map<string, number>();
    for (const competition of this.catalogue()) {
      for (const label of competition.labels) {
        counts.set(label.slug, (counts.get(label.slug) ?? 0) + 1);
      }
    }
    const chips = this.labelChips();
    return COMPETITION_LABELS.filter((option) => counts.has(option.value) || chips.has(option.value)).map((option) => ({
      value: option.value,
      label: option.label,
      count: counts.get(option.value) ?? 0,
      state: chips.get(option.value) ?? null,
    }));
  });

  /** Entry routes present in the catalogue, by name. */
  readonly routeOptions = computed<readonly ChipOption[]>(() => {
    const found = new Map<string, { label: string; count: number }>();
    for (const competition of this.catalogue()) {
      const [slug] = routeValues(competition);
      if (!slug) {
        continue;
      }
      const entry = found.get(slug) ?? { label: competition.competitionTypeName ?? slug, count: 0 };
      found.set(slug, { ...entry, count: entry.count + 1 });
    }
    const chips = this.routeChips();
    for (const slug of chips.keys()) {
      if (!found.has(slug)) {
        found.set(slug, { label: slug, count: 0 });
      }
    }
    return [...found.entries()]
      .map(([value, entry]) => ({ value, ...entry, state: chips.get(value) ?? null }))
      .sort((a, b) => a.label.localeCompare(b.label, 'en-GB'));
  });

  readonly hasCompetitions = computed(() => this.catalogue().length > 0);
  readonly syncLabel = computed(() => formatRelativeTime(this.lastSyncedAt()));

  constructor() {
    effect(() => {
      try {
        globalThis.localStorage?.setItem(VIEW_MODE_KEY, this.viewMode());
      } catch {
        // Private browsing or a quarantined storage partition — preference is optional.
      }
    });
    // Tracking states belong to the signed-in user, so sign-in and sign-out reload the list.
    effect(() => {
      const userId = this.auth.userId();
      if (this.auth.ready() && this.loadedFor !== undefined && this.loadedFor !== userId) {
        this.load();
      }
    });
  }

  load(): void {
    // A newer request supersedes one still in flight, so a quick second sort change wins.
    this.request?.unsubscribe();
    const sequence = ++this.loadSequence;
    if (this.auth.ready()) {
      this.fetch();
      return;
    }
    // Wait for the session so the first request already carries the token.
    this.loading.set(true);
    void this.auth.whenReady().then(() => {
      if (sequence === this.loadSequence) {
        this.fetch();
      }
    });
  }

  private fetch(): void {
    this.loadedFor = this.auth.userId();
    this.loading.set(true);
    this.error.set(null);
    // subscribe kept: load() is called imperatively (refresh, sort, sign-in change) and a newer
    // request must cancel the one in flight, which `request` does; cleaned up with takeUntilDestroyed.
    this.request = this.api
      .listCompetitions({
        sort: this.sort(),
        sortDirection: this.sortDirection(),
        limit: MAX_LIST_LIMIT,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.catalogue.set(response.items);
          this.lastSyncedAt.set(new Date());
          this.loading.set(false);
        },
        error: () => {
          this.error.set('Could not reach the competition service. Check that the API and database are running.');
          this.loading.set(false);
        },
      });
  }

  refresh(): void {
    this.load();
  }

  setSearch(value: string): void {
    this.search.set(value);
  }

  toggleChip(kind: ChipKind, value: string, gesture: ChipGesture): void {
    const target = kind === 'labels' ? this.labelChips : this.routeChips;
    target.update((chips) => {
      const next = new Map(chips);
      const state = nextChipState(chips.get(value), gesture);
      if (state) {
        next.set(value, state);
      } else {
        next.delete(value);
      }
      return next;
    });
  }

  setTrackingFilter(value: TrackingFilter): void {
    this.trackingFilter.set(value);
  }

  setSort(value: string): void {
    if (value === 'ending-soon' || value === 'newest' || value === 'prize-value' || value === 'title') {
      this.sort.set(value);
      this.sortDirection.set(DEFAULT_SORT_DIRECTION[value]);
      this.load();
    }
  }

  toggleSortDirection(): void {
    this.sortDirection.update((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    this.load();
  }

  /** Column-header behaviour: a new column starts in its default direction, the same column flips. */
  sortBy(sort: CompetitionSort): void {
    if (this.sort() === sort) {
      this.toggleSortDirection();
    } else {
      this.setSort(sort);
    }
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  clearFilters(): void {
    this.search.set('');
    this.labelChips.set(new Map());
    this.routeChips.set(new Map());
    this.trackingFilter.set('all');
  }

  dismissError(): void {
    this.error.set(null);
  }

  /**
   * Cycles Neutral → Entered → Ignored → Neutral, updating the signal
   * optimistically and reverting if the API rejects the change.
   */
  toggleTracking(competitionId: string): void {
    const current = this.catalogue().find((competition) => competition.id === competitionId);
    if (current) {
      this.setTracking(competitionId, nextTrackingState(current.trackingState));
    }
  }

  /** Sets one state directly (keyboard E / I / U). Optimistic, reverted if the API rejects it. */
  setTracking(competitionId: string, next: TrackingState): void {
    const current = this.catalogue().find((competition) => competition.id === competitionId);
    if (!current || current.trackingState === next) {
      return;
    }
    if (!this.auth.isAuthenticated()) {
      // Tracking needs an account. Nothing changes and no request is made.
      void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
      return;
    }
    const previous: TrackingState = current.trackingState;
    this.catalogue.update((items) => withTrackingState(items, competitionId, next));

    // subscribe kept: optimistic command with a revert on error, not a data read; cleaned up with takeUntilDestroyed.
    this.api
      .setTracking({ competitionId, state: next })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.catalogue.update((items) => withTrackingState(items, response.competitionId, response.state));
        },
        error: () => {
          this.catalogue.update((items) => withTrackingState(items, competitionId, previous));
          this.error.set('That tracking change could not be saved. Your previous state has been restored.');
        },
      });
  }
}

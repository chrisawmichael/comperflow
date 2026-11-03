import { Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  DEMO_USER_ID,
  MAX_LIST_LIMIT,
  nextTrackingState,
  summarizeTracking,
  type Competition,
  type CompetitionCategory,
  type CompetitionSort,
  type TrackingState,
} from '@comp-pulse/shared-models';
import { CompetitionApiService } from '../services/competition-api.service';
import { withTrackingState } from '../signals/tracking-update';
import {
  filterCompetitions,
  formatRelativeTime,
  parseCategory,
  sortCompetitions,
  type CategoryFilter,
  type TrackingFilter,
  type ViewMode,
} from '../models/view';

const VIEW_MODE_KEY = 'comp-pulse:view-mode';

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

  private readonly catalogue = signal<readonly Competition[]>([]);

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly lastSyncedAt = signal<Date | null>(null);

  readonly search = signal('');
  readonly category = signal<CategoryFilter>('all');
  readonly trackingFilter = signal<TrackingFilter>('all');
  readonly sort = signal<CompetitionSort>('ending-soon');
  readonly viewMode = signal<ViewMode>(readStoredViewMode());

  readonly counts = computed(() => summarizeTracking(this.catalogue()));

  readonly competitions = computed(() =>
    sortCompetitions(
      filterCompetitions(this.catalogue(), {
        search: this.search(),
        category: this.category(),
        tracking: this.trackingFilter(),
      }),
      this.sort(),
    ),
  );

  readonly activeFilterCount = computed(() => {
    let count = 0;
    if (this.search().trim()) count += 1;
    if (this.category() !== 'all') count += 1;
    if (this.trackingFilter() !== 'all') count += 1;
    return count;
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
  }

  load(): void {
    if (this.loading()) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);

    this.api.listCompetitions({ userId: DEMO_USER_ID, limit: MAX_LIST_LIMIT }).subscribe({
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

  setCategory(value: string): void {
    this.category.set(parseCategory(value));
  }

  setTrackingFilter(value: TrackingFilter): void {
    this.trackingFilter.set(value);
  }

  setSort(value: string): void {
    if (value === 'ending-soon' || value === 'newest' || value === 'prize-value' || value === 'title') {
      this.sort.set(value);
    }
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  clearFilters(): void {
    this.search.set('');
    this.category.set('all');
    this.trackingFilter.set('all');
  }

  dismissError(): void {
    this.error.set(null);
  }

  categoryCount(category: CompetitionCategory): number {
    return this.catalogue().filter((competition) => competition.category === category).length;
  }

  /**
   * Cycles Neutral → Entered → Ignored → Neutral, updating the signal
   * optimistically and reverting if the API rejects the change.
   */
  toggleTracking(competitionId: string): void {
    const current = this.catalogue().find((competition) => competition.id === competitionId);
    if (!current) {
      return;
    }

    const previous: TrackingState = current.trackingState;
    const next = nextTrackingState(previous);
    this.catalogue.update((items) => withTrackingState(items, competitionId, next));

    this.api.setTracking({ userId: DEMO_USER_ID, competitionId, state: next }).subscribe({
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

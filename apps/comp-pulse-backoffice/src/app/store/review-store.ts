import { Injectable, computed, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import type {
  Competition,
  CompetitionChannel,
  DashboardStats,
  ReviewAction,
} from '@comp-pulse/shared-models';
import { BackofficeApiService } from '../services/backoffice-api.service';
import { filterQueue } from '../signals/queue-view';
import {
  actionLabel,
  apiErrorMessage,
  availableActions,
  draftFromCompetition,
  overridesFromDraft,
  publishIssue as validatePublish,
  type ReviewDraft,
  type ReviewQueueFilter,
} from '../models/review';

@Injectable({ providedIn: 'root' })
export class ReviewStore {
  private readonly api = inject(BackofficeApiService);

  readonly queue = signal<readonly Competition[]>([]);
  readonly queueFilter = signal<ReviewQueueFilter>('pending');
  readonly search = signal('');
  readonly selectedId = signal<string | null>(null);
  readonly draft = signal<ReviewDraft | null>(null);
  readonly channels = signal<readonly CompetitionChannel[]>([]);
  readonly stats = signal<DashboardStats | null>(null);

  readonly loading = signal(false);
  readonly loadingChannels = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly selected = computed(() => this.queue().find((item) => item.id === this.selectedId()) ?? null);
  readonly actions = computed<readonly ReviewAction[]>(() => {
    const status = this.selected()?.status;
    return status ? availableActions(status) : [];
  });
  readonly publishIssue = computed(() => validatePublish(this.draft()));

  readonly dirty = computed(() => {
    const selected = this.selected();
    const draft = this.draft();
    return !!selected && !!draft && JSON.stringify(draftFromCompetition(selected)) !== JSON.stringify(draft);
  });
  readonly visibleQueue = computed(() => filterQueue(this.queue(), this.search()));

  load(): void {
    if (this.loading()) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);

    forkJoin({
      queue: this.api.reviewQueue({ status: this.queueFilter(), limit: 100 }),
      stats: this.api.stats(),
    }).subscribe({
      next: ({ queue, stats }) => {
        this.queue.set(queue.items);
        this.stats.set(stats);
        this.loading.set(false);

        const current = this.selectedId();
        if (!current || !queue.items.some((item) => item.id === current)) {
          this.selectedId.set(null);
          this.draft.set(null);
          this.channels.set([]);
          if (queue.items.length > 0) {
            this.select(queue.items[0].id);
          }
        }
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  refresh(): void {
    this.load();
  }

  setQueueFilter(filter: ReviewQueueFilter): void {
    if (this.queueFilter() === filter) {
      return;
    }
    this.queueFilter.set(filter);
    this.search.set('');
    this.selectedId.set(null);
    this.draft.set(null);
    this.channels.set([]);
    this.load();
  }

  setSearch(value: string): void {
    this.search.set(value);
  }

  select(competitionId: string): void {
    const competition = this.queue().find((item) => item.id === competitionId);
    if (!competition) {
      return;
    }

    this.selectedId.set(competitionId);
    this.draft.set(draftFromCompetition(competition));
    this.channels.set([]);
    this.error.set(null);
    this.loadingChannels.set(true);

    this.api.competitionDetail(competitionId).subscribe({
      next: (detail) => {
        this.channels.set(detail.channels);
        this.loadingChannels.set(false);
      },
      error: () => {
        this.loadingChannels.set(false);
      },
    });
  }

  updateDraft<K extends keyof ReviewDraft>(field: K, value: ReviewDraft[K]): void {
    this.draft.update((current) => (current ? { ...current, [field]: value } : current));
  }

  resetDraft(): void {
    const competition = this.selected();
    if (competition) {
      this.draft.set(draftFromCompetition(competition));
    }
  }

  submit(action: ReviewAction): void {
    const competition = this.selected();
    const draft = this.draft();
    if (!competition || !draft || this.saving()) {
      return;
    }

    if (action === 'approve') {
      const issue = validatePublish(draft);
      if (issue) {
        this.error.set(issue);
        return;
      }
    }

    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);

    this.api
      .review({ competitionId: competition.id, action, overrides: overridesFromDraft(draft) })
      .subscribe({
        next: (response) => {
          this.saving.set(false);
          this.notice.set(`${actionLabel(action)} · “${response.competition.title}” is now ${response.competition.status}.`);
          this.selectedId.set(null);
          this.draft.set(null);
          this.channels.set([]);
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(error));
        },
      });
  }

  /** Re-reads the header counts; used by other screens after they change listings. */
  refreshStats(): void {
    this.api.stats().subscribe({ next: (stats) => this.stats.set(stats) });
  }

  /** Saves the draft and keeps the listing in its current status. */
  saveEdits(): void {
    const competition = this.selected();
    const draft = this.draft();
    if (!competition || !draft || this.saving()) {
      return;
    }
    if (competition.status === 'live') {
      const issue = validatePublish(draft);
      if (issue) {
        this.error.set(issue);
        return;
      }
    }
    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);
    this.api
      .review({ competitionId: competition.id, action: 'save', overrides: overridesFromDraft(draft) })
      .subscribe({
        next: ({ competition: saved }) => {
          this.saving.set(false);
          this.queue.update((list) => list.map((item) => (item.id === saved.id ? saved : item)));
          this.draft.set(draftFromCompetition(saved));
          this.notice.set(`Saved “${saved.title}”.`);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(error));
        },
      });
  }

  dismissError(): void {
    this.error.set(null);
  }

  dismissNotice(): void {
    this.notice.set(null);
  }
}

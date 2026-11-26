import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, concatMap, forkJoin, from, map, of, toArray } from 'rxjs';
import type {
  Competition,
  CompetitionChannel,
  CompetitionForum,
  DashboardStats,
  ReviewAction,
} from '@comp-pulse/shared-models';
import { BackofficeApiService } from '../services/backoffice-api.service';
import { apiErrorMessage } from '@comp-pulse/store-features';
import { filterQueue } from '../signals/queue-view';
import {
  actionLabel,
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
  private readonly destroyRef = inject(DestroyRef);
  /** After a review action, the listing to open next once the queue reloads. */
  private advanceTo: string | null = null;

  readonly queue = signal<readonly Competition[]>([]);
  readonly queueFilter = signal<ReviewQueueFilter>('pending');
  readonly search = signal('');
  readonly selectedId = signal<string | null>(null);
  readonly draft = signal<ReviewDraft | null>(null);
  /** Detail for the selected listing. Loads when selectedId changes and is idle when nothing is selected. */
  private readonly detail = rxResource({
    params: () => this.selectedId() ?? undefined,
    stream: ({ params }) => this.api.competitionDetail(params).pipe(catchError(() => of(null))),
  });
  readonly channels = computed<readonly CompetitionChannel[]>(() => this.detail.value()?.channels ?? []);
  /** Forum threads the selected listing was captured from. */
  readonly forums = computed<readonly CompetitionForum[]>(() => this.detail.value()?.forums ?? []);
  readonly stats = signal<DashboardStats | null>(null);

  readonly loading = signal(false);
  readonly loadingChannels = computed(() => this.detail.isLoading());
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

  /** Listings ticked for a bulk action. Always a subset of what is loaded. */
  readonly checkedIds = signal<ReadonlySet<string>>(new Set());
  readonly bulkRunning = signal(false);
  readonly checkedVisible = computed(() => this.visibleQueue().filter((item) => this.checkedIds().has(item.id)));
  readonly allVisibleChecked = computed(
    () => this.visibleQueue().length > 0 && this.checkedVisible().length === this.visibleQueue().length,
  );
  /** Actions that make sense for every listing on the current tab. */
  readonly bulkActions = computed<readonly ReviewAction[]>(() => {
    const filter = this.queueFilter();
    return filter === 'all' ? [] : availableActions(filter);
  });

  load(): void {
    if (this.loading()) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);

    // subscribe kept: the queue is local state that actions rewrite and the result drives selection; cleaned up with takeUntilDestroyed.
    forkJoin({
      queue: this.api.reviewQueue({ status: this.queueFilter(), limit: 100 }),
      stats: this.api.stats(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ queue, stats }) => {
        this.queue.set(queue.items);
        this.stats.set(stats);
        this.checkedIds.update((ids) => new Set([...ids].filter((id) => queue.items.some((item) => item.id === id))));
        this.loading.set(false);

        const current = this.selectedId();
        const advanceTo = this.advanceTo;
        this.advanceTo = null;
        if (!current || !queue.items.some((item) => item.id === current)) {
          this.selectedId.set(null);
          this.draft.set(null);
          const next = queue.items.find((item) => item.id === advanceTo) ?? queue.items[0];
          if (next) {
            this.select(next.id);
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
    this.checkedIds.set(new Set());
    this.search.set('');
    this.selectedId.set(null);
    this.draft.set(null);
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
    this.error.set(null);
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

  /** The listing below this one in the visible queue, or the one above when it is last. */
  private neighbourOf(competitionId: string): string | null {
    const items = this.visibleQueue();
    const index = items.findIndex((item) => item.id === competitionId);
    if (index === -1) {
      return null;
    }
    return items[index + 1]?.id ?? items[index - 1]?.id ?? null;
  }

  /** Keyboard approve / reject: only for a pending listing, and only when the action is allowed. */
  shortcut(action: 'approve' | 'reject'): boolean {
    const selected = this.selected();
    if (!selected || selected.status !== 'pending' || this.saving() || !this.actions().includes(action)) {
      return false;
    }
    this.submit(action);
    return true;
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
    const advanceTo = this.neighbourOf(competition.id);
    // subscribe kept: a command, not a data read; cleaned up with takeUntilDestroyed.
    this.api
      .review({ competitionId: competition.id, action, overrides: overridesFromDraft(draft) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.saving.set(false);
          this.notice.set(`${actionLabel(action)} · “${response.competition.title}” is now ${response.competition.status}.`);
          this.advanceTo = advanceTo;
          this.selectedId.set(null);
          this.draft.set(null);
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
    // subscribe kept: fire-and-forget count refresh; cleaned up with takeUntilDestroyed.
    this.api.stats().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: (stats) => this.stats.set(stats) });
  }

  toggleChecked(competitionId: string): void {
    this.checkedIds.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(competitionId)) {
        next.add(competitionId);
      }
      return next;
    });
  }

  /** Ticks every listing the filter currently shows, or clears them when all are ticked. */
  toggleAllVisible(): void {
    if (this.allVisibleChecked()) {
      this.checkedIds.set(new Set());
      return;
    }
    this.checkedIds.set(new Set(this.visibleQueue().map((item) => item.id)));
  }

  clearChecked(): void {
    this.checkedIds.set(new Set());
  }

  /**
   * Applies one action to every ticked listing, one request at a time. Approving
   * skips listings with no end date, because they cannot be published; the
   * notice says how many were skipped.
   */
  submitBulk(action: ReviewAction): void {
    if (this.bulkRunning() || this.saving()) {
      return;
    }
    const targets = this.checkedVisible();
    if (targets.length === 0) {
      return;
    }
    const runnable = action === 'approve' ? targets.filter((item) => item.endDate) : targets;
    const skipped = targets.length - runnable.length;
    if (runnable.length === 0) {
      this.error.set(`None of the ${targets.length} selected listings has an end date, so none can be published.`);
      return;
    }
    this.bulkRunning.set(true);
    this.error.set(null);
    this.notice.set(null);
    // subscribe kept: one bulk command whose combined result builds the notice; cleaned up with takeUntilDestroyed.
    from(runnable)
      .pipe(
        concatMap((item) =>
          this.api.review({ competitionId: item.id, action }).pipe(
            map(() => ({ ok: true as const, title: item.title })),
            catchError((error: unknown) => of({ ok: false as const, title: item.title, message: apiErrorMessage(error) })),
          ),
        ),
        toArray(),
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((results) => {
        const done = results.filter((result) => result.ok).length;
        const failures = results.filter((result) => !result.ok);
        const parts = [`${actionLabel(action)}: ${done} listing${done === 1 ? '' : 's'}`];
        if (skipped > 0) {
          parts.push(`${skipped} skipped (no end date)`);
        }
        this.notice.set(`${parts.join(', ')}.`);
        if (failures.length > 0) {
          const first = failures[0] as { title: string; message: string };
          this.error.set(`${failures.length} failed. “${first.title}”: ${first.message}`);
        }
        this.bulkRunning.set(false);
        this.checkedIds.set(new Set());
        this.selectedId.set(null);
        this.draft.set(null);
        this.load();
      });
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
    // subscribe kept: a command, not a data read; cleaned up with takeUntilDestroyed.
    this.api
      .review({ competitionId: competition.id, action: 'save', overrides: overridesFromDraft(draft) })
      .pipe(takeUntilDestroyed(this.destroyRef))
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

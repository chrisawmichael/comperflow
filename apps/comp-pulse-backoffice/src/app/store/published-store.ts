import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Competition } from '@comp-pulse/shared-models';
import { BackofficeApiService } from '../services/backoffice-api.service';
import { apiErrorMessage } from '@comp-pulse/store-features';
import { filterQueue } from '../signals/queue-view';
import {
  draftFromCompetition,
  overridesFromDraft,
  publishIssue,
  type ReviewDraft,
} from '../models/review';
import { ReviewStore } from './review-store';

/** State for the Published screen: live listings, in-place edits and deletion. */
@Injectable({ providedIn: 'root' })
export class PublishedStore {
  private readonly api = inject(BackofficeApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly review = inject(ReviewStore);

  readonly items = signal<readonly Competition[]>([]);
  readonly total = signal(0);
  readonly search = signal('');
  readonly selectedId = signal<string | null>(null);
  readonly draft = signal<ReviewDraft | null>(null);
  readonly confirmingDelete = signal(false);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly deleting = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly visible = computed(() => filterQueue(this.items(), this.search()));
  readonly selected = computed(() => this.items().find((item) => item.id === this.selectedId()) ?? null);
  readonly issue = computed(() => publishIssue(this.draft()));
  readonly dirty = computed(() => {
    const selected = this.selected();
    const draft = this.draft();
    return !!selected && !!draft && JSON.stringify(draftFromCompetition(selected)) !== JSON.stringify(draft);
  });

  load(): void {
    if (this.loading()) {
      return;
    }
    this.loading.set(true);
    // subscribe kept: the list is local state that saves and deletes rewrite; cleaned up with takeUntilDestroyed.
    this.error.set(null);
    this.api.reviewQueue({ status: 'live', limit: 200 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        this.items.set(response.items);
        this.total.set(response.total);
        this.loading.set(false);
        const current = this.selectedId();
        if (current && !response.items.some((item) => item.id === current)) {
          this.clearSelection();
        }
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  setSearch(value: string): void {
    this.search.set(value);
  }

  select(competitionId: string): void {
    const competition = this.items().find((item) => item.id === competitionId);
    if (!competition) {
      return;
    }
    this.selectedId.set(competitionId);
    this.draft.set(draftFromCompetition(competition));
    this.confirmingDelete.set(false);
    this.error.set(null);
  }

  closeEditor(): void {
    this.clearSelection();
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

  /** Saves the edits and leaves the listing live. */
  save(): void {
    const competition = this.selected();
    const draft = this.draft();
    if (!competition || !draft || this.saving()) {
      return;
    }
    const issue = publishIssue(draft);
    if (issue) {
      this.error.set(issue);
      return;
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
          this.items.update((list) => list.map((item) => (item.id === saved.id ? saved : item)));
          this.draft.set(draftFromCompetition(saved));
          this.notice.set(`Saved “${saved.title}”.`);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(error));
        },
      });
  }

  requestDelete(): void {
    if (this.selected()) {
      this.confirmingDelete.set(true);
    }
  }

  cancelDelete(): void {
    this.confirmingDelete.set(false);
  }

  /** Permanently deletes the selected listing. Only runs after requestDelete(). */
  confirmDelete(): void {
    const competition = this.selected();
    if (!competition || !this.confirmingDelete() || this.deleting()) {
      return;
    }
    this.deleting.set(true);
    this.error.set(null);
    // subscribe kept: a command, not a data read; cleaned up with takeUntilDestroyed.
    this.notice.set(null);
    this.api.deleteCompetition({ competitionId: competition.id }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        this.deleting.set(false);
        this.items.update((list) => list.filter((item) => item.id !== response.id));
        this.total.update((count) => Math.max(0, count - 1));
        this.clearSelection();
        this.notice.set(`Deleted “${response.title}”.`);
        this.review.refreshStats();
      },
      error: (error: unknown) => {
        this.deleting.set(false);
        this.confirmingDelete.set(false);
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

  private clearSelection(): void {
    this.selectedId.set(null);
    this.draft.set(null);
    this.confirmingDelete.set(false);
  }
}

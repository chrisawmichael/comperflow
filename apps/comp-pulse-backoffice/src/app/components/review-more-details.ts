import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { moreDetailsCount, triStateFrom, type TextField, type TriStateField } from '../models/review';
import { ReviewStore } from '../store/review-store';

/** The little-used listing fields, collapsed by default with a count of the ones filled in. */
@Component({
  selector: 'cp-review-more-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './review-more-details.html',
  styleUrl: './review-more-details.css',
})
export class ReviewMoreDetails {
  protected readonly store = inject(ReviewStore);
  protected readonly expanded = signal(false);
  protected readonly count = computed(() => {
    const draft = this.store.draft();
    return draft ? moreDetailsCount(draft) : 0;
  });

  protected toggle(): void {
    this.expanded.update((value) => !value);
  }

  protected setText(field: TextField, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    this.store.updateDraft(field, target.value);
  }

  protected setTriState(field: TriStateField, event: Event): void {
    const target = event.target as HTMLSelectElement;
    this.store.updateDraft(field, triStateFrom(target.value));
  }
}

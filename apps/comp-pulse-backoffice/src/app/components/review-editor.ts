import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { COMPETITION_CATEGORIES, isCompetitionCategory } from '@comp-pulse/shared-models';
import { ReviewStore } from '../store/review-store';
import {
  actionButtonStyle,
  actionLabel,
  formatDateTime,
  formatPrize,
  statusLabel,
  type ReviewDraft,
} from '../models/review';

type TextField = Exclude<keyof ReviewDraft, 'category'>;

@Component({
  selector: 'cp-review-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './review-editor.html',
  styleUrl: './review-editor.css',
})
export class ReviewEditor {
  protected readonly store = inject(ReviewStore);
  protected readonly categories = COMPETITION_CATEGORIES;
  protected readonly actionLabel = actionLabel;
  protected readonly actionStyle = actionButtonStyle;
  protected readonly statusLabel = statusLabel;
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatPrize = formatPrize;

  protected setText(field: TextField, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    this.store.updateDraft(field, target.value);
  }

  protected setCategory(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (isCompetitionCategory(value)) {
      this.store.updateDraft('category', value);
    }
  }
}

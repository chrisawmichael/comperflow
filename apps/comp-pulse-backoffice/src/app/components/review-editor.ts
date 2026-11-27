import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  COMPETITION_LABELS,
  isCompetitionCategory,
  type CompetitionCategory,
} from '@comp-pulse/shared-models';
import { reviewKeyAction } from '../keyboard/review-keys';
import { ReviewStore } from '../store/review-store';
import { EntryQuestionsEditor } from './entry-questions-editor';
import {
  actionButtonStyle,
  actionLabel,
  formatDateTime,
  formatPrize,
  statusLabel,
  type ReviewDraft,
} from '../models/review';

type TextField = Exclude<keyof ReviewDraft, 'labels' | 'entryQuestions'>;

@Component({
  selector: 'cp-review-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EntryQuestionsEditor],
  templateUrl: './review-editor.html',
  styleUrl: './review-editor.css',
  host: {
    '(document:keydown)': 'onKeydown($event)',
  },
})
export class ReviewEditor {
  protected readonly store = inject(ReviewStore);
  protected readonly labels = COMPETITION_LABELS;
  protected readonly actionLabel = actionLabel;
  protected readonly actionStyle = actionButtonStyle;
  protected readonly statusLabel = statusLabel;
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatPrize = formatPrize;

  protected onKeydown(event: KeyboardEvent): void {
    const action = reviewKeyAction(event);
    if (action && this.store.shortcut(action)) {
      event.preventDefault();
    }
  }

  protected setText(field: TextField, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement;
    this.store.updateDraft(field, target.value);
  }

  protected hasLabel(slug: CompetitionCategory): boolean {
    return this.store.draft()?.labels.includes(slug) ?? false;
  }

  protected toggleLabel(slug: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const draft = this.store.draft();
    if (!draft || !isCompetitionCategory(slug)) {
      return;
    }
    const next = checked
      ? [...draft.labels, slug]
      : draft.labels.filter((value) => value !== slug);
    this.store.updateDraft('labels', [...new Set(next)]);
  }
}

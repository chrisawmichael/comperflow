import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  COMPETITION_LABELS,
  COMPETITION_TYPE_OPTIONS,
  COMPETITION_TYPE_SLUGS,
  ENTRY_FREQUENCY_OPTIONS,
  entryLinkTarget,
  isCompetitionCategory,
  isMailtoLink,
  type CompetitionCategory,
} from '@comperflow/shared-models';
import { reviewKeyAction } from '../keyboard/review-keys';
import { ReviewStore } from '../store/review-store';
import { EntryQuestionsEditor } from './entry-questions-editor';
import { ReviewMoreDetails } from './review-more-details';
import { TermsReader } from './terms-reader';
import {
  actionButtonStyle,
  actionLabel,
  channelOrigin,
  formatDateTime,
  formatPrize,
  isWebUrl,
  statusLabel,
  type TextField,
} from '../models/review';


@Component({
  selector: 'cf-review-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EntryQuestionsEditor, ReviewMoreDetails, TermsReader],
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
  protected readonly channelOrigin = channelOrigin;
  protected readonly isWebUrl = isWebUrl;
  protected readonly isMailtoLink = isMailtoLink;
  protected readonly linkTarget = entryLinkTarget;
  protected readonly typeOptions = COMPETITION_TYPE_SLUGS.map((slug) => ({
    value: slug,
    label: COMPETITION_TYPE_OPTIONS[slug],
  }));
  protected readonly frequencyOptions = Object.entries(ENTRY_FREQUENCY_OPTIONS).map(([value, label]) => ({
    value,
    label,
  }));

  protected onKeydown(event: KeyboardEvent): void {
    const action = reviewKeyAction(event);
    if (action && this.store.shortcut(action)) {
      event.preventDefault();
    }
  }

  protected setText(field: TextField, event: Event): void {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    this.store.updateDraft(field, target.value);
  }

  protected dismissSuggestedLabel(): void {
    this.store.updateDraft('suggestedLabel', '');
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

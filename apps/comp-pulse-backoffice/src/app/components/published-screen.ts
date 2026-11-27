import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import {
  COMPETITION_LABELS,
  isCompetitionCategory,
  type CompetitionCategory,
} from '@comp-pulse/shared-models';
import { PublishedStore } from '../store/published-store';
import { EntryQuestionsEditor } from './entry-questions-editor';
import { formatDate, formatDateTime, formatPrize, type ReviewDraft } from '../models/review';

type TextField = Exclude<keyof ReviewDraft, 'labels' | 'entryQuestions'>;

@Component({
  selector: 'cp-published-screen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EntryQuestionsEditor],
  templateUrl: './published-screen.html',
  styleUrl: './published-screen.css',
})
export class PublishedScreen implements OnInit {
  protected readonly store = inject(PublishedStore);
  protected readonly labels = COMPETITION_LABELS;
  protected readonly formatDate = formatDate;
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatPrize = formatPrize;

  ngOnInit(): void {
    this.store.load();
  }

  protected setSearch(event: Event): void {
    this.store.setSearch((event.target as HTMLInputElement).value);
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
    const next = checked ? [...draft.labels, slug] : draft.labels.filter((value) => value !== slug);
    this.store.updateDraft('labels', [...new Set(next)]);
  }
}

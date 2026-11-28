import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { LabelSuggestionsStore } from '../store/label-suggestions-store';
/** Read-only list of suggested label names, so the reviewer can see which new label is worth adding. */
@Component({
  selector: 'cp-label-suggestions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './label-suggestions.html',
  styleUrl: './label-suggestions.css',
})
export class LabelSuggestions {
  protected readonly store = inject(LabelSuggestionsStore);
}

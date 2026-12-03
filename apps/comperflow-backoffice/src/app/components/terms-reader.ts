import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MAX_TERMS_TEXT_CHARS } from '@comperflow/shared-models';
import { applyFinding, termsRows, type TermsField } from '../models/review';
import { ReviewStore } from '../store/review-store';
import { TermsStore } from '../store/terms-store';

/**
 * Reads a listing's terms and conditions (from its URL or pasted text) and lists
 * what they state that differs from the draft. Accepting a row only edits the
 * draft; the reviewer still saves it. Pasted text stays here and is dropped when
 * another listing is selected.
 */
@Component({
  selector: 'cf-terms-reader',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './terms-reader.html',
  styleUrl: './terms-reader.css',
})
export class TermsReader {
  protected readonly review = inject(ReviewStore);
  protected readonly terms = inject(TermsStore);
  protected readonly pasteOpen = signal(false);
  protected readonly pasted = signal('');
  protected readonly maxChars = MAX_TERMS_TEXT_CHARS;

  protected readonly rows = computed(() => {
    const findings = this.terms.findings();
    const draft = this.review.draft();
    return findings && draft ? termsRows(findings, draft) : [];
  });
  protected readonly canReadUrl = computed(
    () => !this.terms.loading() && !!this.review.draft()?.termsUrl.trim(),
  );
  protected readonly canReadText = computed(() => !this.terms.loading() && this.pasted().trim().length > 0);

  constructor() {
    effect(() => {
      this.review.selectedId();
      untracked(() => {
        this.terms.clear();
        this.pasted.set('');
        this.pasteOpen.set(false);
      });
    });
  }

  protected togglePaste(): void {
    this.pasteOpen.update((open) => !open);
  }

  protected setPasted(event: Event): void {
    this.pasted.set((event.target as HTMLTextAreaElement).value);
  }

  protected readUrl(): void {
    const competitionId = this.review.selectedId();
    const termsUrl = this.review.draft()?.termsUrl.trim();
    if (competitionId && termsUrl) {
      this.terms.read({ competitionId, termsUrl });
    }
  }

  protected readText(): void {
    const competitionId = this.review.selectedId();
    const text = this.pasted().trim();
    if (competitionId && text) {
      this.terms.read({ competitionId, text });
    }
  }

  protected accept(field: TermsField): void {
    const findings = this.terms.findings();
    const draft = this.review.draft();
    if (findings && draft) {
      this.review.updateDraft(field, applyFinding(draft, field, findings)[field]);
    }
  }

  protected acceptAll(): void {
    for (const row of this.rows()) {
      this.accept(row.field);
    }
  }
}

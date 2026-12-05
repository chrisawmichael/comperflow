import type { EntryQuestionKind } from '@comperflow/shared-models';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { createCopyState } from './copy-state';

/** One quiz question (or tie-breaker) and its answer for a competition. Renders nothing when neither is known. */
@Component({
  selector: 'cf-entry-question',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (question() || answer()) {
      <dl class="qa" data-testid="entry-question">
        @if (question()) {
          <div class="qa__row">
            <dt>{{ kind() === 'tiebreaker' ? 'Tie-breaker' : 'Question' }}</dt>
            <dd data-testid="entry-question-text">{{ question() }}</dd>
          </div>
        }
        @if (answer(); as value) {
          <div class="qa__row qa__row--answer">
            <dt>Answer</dt>
            <dd>
              <span class="answer" data-testid="entry-answer-text">{{ value }}</span>
              <!-- Only the icon copies, so the answer text can be selected by hand. -->
              <button
                type="button"
                class="copy"
                [class.is-copied]="copied()"
                data-testid="entry-answer-copy"
                [attr.aria-label]="'Copy answer: ' + value"
                [title]="copied() ? 'Copied!' : 'Copy answer'"
                (click)="copy(value, $event)"
              >
                @if (copied()) {
                  <span class="copy__done">Copied!</span>
                } @else {
                  <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" /></svg>
                }
              </button>
              <span class="visually-hidden" aria-live="polite">{{ copied() ? 'Answer copied' : '' }}</span>
            </dd>
          </div>
        }
      </dl>
    }
  `,
  styleUrl: './entry-question.css',
})
export class EntryQuestion {
  readonly question = input<string | null | undefined>(null);
  readonly answer = input<string | null | undefined>(null);
  readonly kind = input<EntryQuestionKind>('question');
  private readonly state = createCopyState();
  protected readonly copied = this.state.copied;
  protected async copy(value: string, event: Event): Promise<void> {
    // Copying must never count as a click on the row or card around it.
    event.stopPropagation();
    await this.state.copy(value);
  }
}

import type { EntryQuestionKind } from '@comp-pulse/shared-models';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';

/** One quiz question (or tie-breaker) and its answer for a competition. Renders nothing when neither is known. */
@Component({
  selector: 'cp-entry-question',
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
              <button
                type="button"
                class="copy"
                [class.is-copied]="copied()"
                data-testid="entry-answer-copy"
                [attr.aria-label]="'Copy answer: ' + value"
                [title]="copied() ? 'Copied!' : 'Click to copy'"
                (click)="copy(value, $event)"
              >
                <span data-testid="entry-answer-text">{{ value }}</span>
                <span class="copy__hint" aria-hidden="true">{{ copied() ? 'Copied!' : '⧉' }}</span>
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
  protected readonly copied = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearTimer());
  }

  protected async copy(value: string, event: Event): Promise<void> {
    // Copying must never count as a click on the row or card around it.
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Clipboard needs a secure context and permission; without it the text stays selectable.
      return;
    }
    this.copied.set(true);
    this.clearTimer();
    this.timer = setTimeout(() => this.copied.set(false), 1500);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

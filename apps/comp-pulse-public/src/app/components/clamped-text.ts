import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  inject,
  input,
  signal,
  viewChild,
  DestroyRef,
  computed,
} from '@angular/core';
import { descriptionSegments } from '../models/copy-segments';
import { CopyButton } from './copy-button';

/**
 * Shows text clamped to a few lines. A "View more" toggle appears only when the text really is
 * cut off at the current width, and follows resizes. Copy icons follow an email entry's address
 * and subject, and the first heading of a crossword answer list.
 */
@Component({
  selector: 'cp-clamped-text',
  imports: [CopyButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p #text class="text" [class.is-clamped]="!expanded()" [style.--lines]="lines()" data-testid="description">@for (segment of segments(); track $index) {<span>{{ segment.text }}</span>@if (segment.copy; as copy) {<cp-copy-button [value]="copy.value" [label]="copy.label" />}}</p>
    @if (overflowing() || expanded()) {
      <button type="button" class="more" data-testid="description-toggle" [attr.aria-expanded]="expanded()" (click)="toggle()">
        {{ expanded() ? 'View less' : 'View more…' }}
      </button>
    }
  `,
  styleUrl: './clamped-text.css',
})
export class ClampedText {
  readonly value = input.required<string>({ alias: 'text' });
  readonly lines = input(2);
  /** The listing's entry link. A mailto: link puts copy icons after its address and subject in the text. */
  readonly entryUrl = input('');
  /** The text split around copy icons: email address, subject and crossword answers. */
  protected readonly segments = computed(() => descriptionSegments(this.value(), this.entryUrl()));
  protected readonly expanded = signal(false);
  protected readonly overflowing = signal(false);
  private readonly paragraph = viewChild.required<ElementRef<HTMLElement>>('text');
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      const element = this.paragraph().nativeElement;
      const measure = (): void => {
        // While expanded the clamp is off, so keep the last answer instead of re-measuring.
        if (!this.expanded()) {
          this.overflowing.set(element.scrollHeight > element.clientHeight + 1);
        }
      };
      measure();
      if (typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      this.destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected toggle(): void {
    this.expanded.update((value) => !value);
  }
}

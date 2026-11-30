import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
/** A small copy icon (two squares). Copies `value` as plain text, line breaks included. */
@Component({
  selector: 'cp-copy-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<button
      type="button"
      class="copy-icon"
      [class.is-copied]="copied()"
      data-testid="copy-button"
      [attr.data-copy]="label()"
      [attr.aria-label]="'Copy ' + label()"
      [title]="copied() ? 'Copied!' : 'Copy ' + label()"
      (click)="copy($event)"
    >
      @if (copied()) {
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" /></svg>
      } @else {
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" /></svg>
      }
    </button><span class="visually-hidden" aria-live="polite">{{ copied() ? label() + ' copied' : '' }}</span>`,
  styles: `
    :host {
      display: inline;
      white-space: normal;
    }
    .copy-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.25rem;
      height: 1.25rem;
      margin: 0 0.1rem 0 0.2rem;
      padding: 0;
      border: 0;
      border-radius: var(--radius-sm);
      background: none;
      color: var(--color-text-tertiary);
      vertical-align: -0.3em;
      cursor: copy;
    }
    .copy-icon:hover,
    .copy-icon:focus-visible {
      color: var(--color-accent);
      background: var(--color-bg-inset);
    }
    .copy-icon.is-copied {
      color: var(--color-accent);
    }
    svg {
      width: 0.9rem;
      height: 0.9rem;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.4;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class CopyButton {
  readonly value = input.required<string>();
  /** What is copied, as read out: "email address", "subject", "answers". */
  readonly label = input.required<string>();
  protected readonly copied = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearTimer());
  }
  protected async copy(event: Event): Promise<void> {
    // Copying must never count as a click on the row or card around it.
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(this.value());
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

import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { NetworkActivity } from './network-activity';

/** How long a request may run before the lightbox appears, so quick calls do not flash it. */
const SHOW_DELAY_MS = 150;

/** Full-screen lightbox with a spinner while any HTTP request is in flight. */
@Component({
  selector: 'cp-loading-overlay',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- The status region stays mounted and empty while idle: a live region added together with
         its text is often not announced, so only its contents are toggled. -->
    <div class="status" role="status" aria-live="polite" aria-atomic="true">
      @if (visible()) {
        <div class="lightbox" data-testid="loading-lightbox">
          <div class="lightbox__panel">
            <span class="lightbox__spinner" aria-hidden="true" data-testid="loading-spinner"></span>
            <span class="lightbox__label">Loading…</span>
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: contents;
    }
    /* An empty box in flow while idle; the lightbox inside it is fixed, so neither takes layout space. */
    .status {
      display: contents;
    }
    .lightbox {
      position: fixed;
      inset: 0;
      z-index: 1000;
      display: grid;
      place-items: center;
      background: color-mix(in srgb, var(--color-bg-page) 55%, transparent);
      backdrop-filter: blur(2px);
      cursor: progress;
    }
    .lightbox__panel {
      display: flex;
      align-items: center;
      gap: 0.7rem;
      padding: 0.9rem 1.1rem;
      border: 1px solid var(--color-border-subtle);
      border-radius: var(--radius-md);
      background: var(--color-bg-surface);
      box-shadow: var(--shadow-elevated);
      color: var(--color-text-secondary);
      font-size: 0.82rem;
      font-weight: 600;
    }
    .lightbox__spinner {
      width: 1.3rem;
      height: 1.3rem;
      border: 2px solid color-mix(in srgb, var(--color-accent) 25%, transparent);
      border-top-color: var(--color-accent);
      border-radius: 999px;
      animation: lightbox-spin 700ms linear infinite;
    }
    @keyframes lightbox-spin {
      to {
        transform: rotate(360deg);
      }
    }
    /* Reduced motion: the ring stays as a static marker and the label carries the message. */
    @media (prefers-reduced-motion: reduce) {
      .lightbox__spinner {
        animation: none;
      }
    }
  `,
})
export class LoadingOverlay {
  private readonly activity = inject(NetworkActivity);
  protected readonly visible = signal(false);

  constructor() {
    effect((onCleanup) => {
      if (!this.activity.busy()) {
        this.visible.set(false);
        return;
      }
      const timer = setTimeout(() => this.visible.set(true), SHOW_DELAY_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }
}

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { THEME_OPTIONS, ThemeService, type ThemePreference } from './theme.service';

/** System / Light / Dark switch. Styled with semantic tokens only. */
@Component({
  selector: 'cf-theme-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="toggle" role="group" aria-label="Colour theme">
      @for (option of options; track option.value) {
        <button
          type="button"
          class="option"
          [attr.data-testid]="'theme-' + option.value"
          [attr.aria-pressed]="theme.preference() === option.value"
          [class.is-active]="theme.preference() === option.value"
          (click)="pick(option.value, $event)"
        >
          {{ option.label }}
        </button>
      }
    </div>
  `,
  styles: `
    .toggle {
      display: inline-flex;
      padding: 2px;
      border: 1px solid var(--color-border-strong);
      border-radius: 999px;
      background: var(--color-bg-surface);
    }
    .option {
      padding: 0.22rem 0.6rem;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--color-text-secondary);
      font-size: 0.72rem;
      font-weight: 600;
    }
    .option:hover {
      color: var(--color-text-primary);
    }
    .option.is-active {
      background: var(--color-accent);
      color: var(--color-on-accent);
    }
  `,
})
export class ThemeToggle {
  protected readonly theme = inject(ThemeService);
  protected readonly options = THEME_OPTIONS;

  /** The wipe opens from the middle of the button pressed, keyboard activation included. */
  protected pick(preference: ThemePreference, event: MouseEvent): void {
    const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    this.theme.set(preference, rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined);
  }
}

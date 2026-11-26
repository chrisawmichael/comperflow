import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { ChipOption } from '../store/competition-store';
import type { ChipGesture } from '../models/view';

export interface ChipToggle {
  readonly value: string;
  readonly gesture: ChipGesture;
}

/**
 * A row of include / exclude chips. Click includes (again clears). Right-click, or the "−"
 * control beside each chip, excludes (again clears). Each chip states its state in text and
 * through aria-pressed, so colour is never the only signal.
 */
@Component({
  selector: 'cp-filter-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (options().length > 0) {
      <div class="chips" role="group" [attr.aria-label]="legend()" [attr.data-testid]="'chips-' + kind()">
        <span class="chips__legend">{{ legend() }}</span>
        @for (option of options(); track option.value) {
          <span class="chip" [attr.data-state]="option.state ?? 'none'">
            <button
              type="button"
              class="chip__main"
              [attr.data-testid]="kind() + '-chip-' + option.value"
              [attr.aria-pressed]="option.state === 'include'"
              [attr.title]="option.state === 'exclude' ? 'Excluded. Click to include instead' : 'Click to include. Right-click to exclude'"
              (click)="emit(option.value, 'include')"
              (contextmenu)="exclude($event, option.value)"
            >
              @if (option.state === 'exclude') {
                <span class="visually-hidden">Excluding</span>
                <span class="chip__mark" aria-hidden="true">−</span>
              } @else if (option.state === 'include') {
                <span class="chip__mark" aria-hidden="true">✓</span>
              }
              {{ option.label }}
              <span class="chip__count tabular">{{ option.count }}</span>
            </button>
            <button
              type="button"
              class="chip__exclude"
              [attr.data-testid]="kind() + '-chip-exclude-' + option.value"
              [attr.aria-pressed]="option.state === 'exclude'"
              [attr.aria-label]="(option.state === 'exclude' ? 'Stop excluding ' : 'Exclude ') + option.label"
              [attr.title]="option.state === 'exclude' ? 'Stop excluding' : 'Exclude'"
              (click)="emit(option.value, 'exclude')"
            >
              −
            </button>
          </span>
        }
      </div>
    }
  `,
  styleUrl: './filter-chips.css',
})
export class FilterChips {
  readonly legend = input.required<string>();
  readonly kind = input.required<string>();
  readonly options = input.required<readonly ChipOption[]>();
  readonly toggled = output<ChipToggle>();

  protected emit(value: string, gesture: ChipGesture): void {
    this.toggled.emit({ value, gesture });
  }

  protected exclude(event: MouseEvent, value: string): void {
    event.preventDefault();
    this.emit(value, 'exclude');
  }
}

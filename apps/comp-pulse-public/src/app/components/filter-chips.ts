import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { ChipOption } from '../store/competition-store';
import type { ChipGesture } from '../models/view';
export interface ChipToggle {
  readonly value: string;
  readonly gesture: ChipGesture;
}
/**
 * A row of three-state filter chips. A click cycles no effect → include (green, ✓) → exclude
 * (red, struck through) → no effect. Right-click jumps straight to exclude. Each chip states its
 * state and the next click in its accessible name, so colour is never the only signal.
 */
@Component({
  selector: 'cp-filter-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (options().length > 0) {
      <div class="chips" role="group" [attr.aria-label]="legend()" [attr.data-testid]="'chips-' + kind()">
        <span class="chips__legend">{{ legend() }}</span>
        @for (option of options(); track option.value) {
          <button
            type="button"
            class="chip"
            [attr.data-state]="option.state ?? 'none'"
            [attr.data-testid]="kind() + '-chip-' + option.value"
            [attr.aria-label]="describe(option.label, option.count, option.state)"
            [attr.title]="hint(option.state)"
            (click)="emit(option.value, 'cycle')"
            (contextmenu)="exclude($event, option.value)"
          >
            <!-- The mark slot is always there, so a chip keeps its width in every state. -->
            <span class="chip__mark" aria-hidden="true">{{ option.state === 'include' ? '✓' : option.state === 'exclude' ? '⊘' : '' }}</span>
            <span class="chip__label">{{ option.label }}</span>
            <span class="chip__count tabular">({{ option.count }})</span>
          </button>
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
  protected describe(label: string, count: number, state: ChipOption['state']): string {
    const listings = count === 1 ? '1 listing' : `${count} listings`;
    if (state === 'include') {
      return `${label}, ${listings}: showing only these. Click to hide them instead`;
    }
    if (state === 'exclude') {
      return `${label}, ${listings}: hidden. Click to clear`;
    }
    return `${label}, ${listings}: no filter. Click to show only these, right-click to hide them`;
  }
  protected hint(state: ChipOption['state']): string {
    if (state === 'include') {
      return 'Showing only these. Click to hide them instead';
    }
    if (state === 'exclude') {
      return 'Hidden. Click to clear';
    }
    return 'Click to show only these. Right-click to hide them';
  }
  protected emit(value: string, gesture: ChipGesture): void {
    this.toggled.emit({ value, gesture });
  }
  protected exclude(event: MouseEvent, value: string): void {
    event.preventDefault();
    this.emit(value, 'exclude');
  }
}

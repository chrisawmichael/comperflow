import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import {
  nextTrackingState,
  trackingActionLabel,
  trackingLabel,
  type TrackingState,
} from '@comperflow/shared-models';

@Component({
  selector: 'cf-tracking-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="toggle"
      [attr.data-state]="state()"
      [attr.data-testid]="'tracking-toggle-' + competitionId()"
      [attr.aria-label]="actionLabel()"
      [attr.title]="actionLabel()"
      [disabled]="pending()"
      [attr.aria-busy]="pending() ? 'true' : null"
      (click)="advance()"
    >
      <span class="toggle__icon" aria-hidden="true">{{ icon() }}</span>
      <span class="toggle__label">{{ label() }}</span>
    </button>
  `,
  styleUrl: './tracking-toggle.css',
})
export class TrackingToggle {
  readonly competitionId = input.required<string>();
  readonly state = input.required<TrackingState>();
  /** A change for this listing is in flight: the control is off until the server answers. */
  readonly pending = input(false);
  readonly toggled = output<TrackingState>();

  protected readonly label = computed(() => trackingLabel(this.state()));
  protected readonly actionLabel = computed(() => trackingActionLabel(this.state()));
  protected readonly icon = computed(() => {
    switch (this.state()) {
      case 'neutral':
        return '○';
      case 'entered':
        return '✓';
      case 'ignored':
        return '✕';
    }
  });

  protected advance(): void {
    this.toggled.emit(nextTrackingState(this.state()));
  }
}

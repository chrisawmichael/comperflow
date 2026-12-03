import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** "How to enter": the actions a competition needs, in the page's order. Renders nothing when none are known. */
@Component({
  selector: 'cf-entry-requirements',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (steps().length > 0) {
      <div class="steps" data-testid="entry-requirements">
        <span class="steps__label">How to enter</span>
        <ul>
          @for (step of steps(); track $index) {
            <li data-testid="entry-requirement">{{ step }}</li>
          }
        </ul>
      </div>
    }
  `,
  styleUrl: './entry-requirements.css',
})
export class EntryRequirements {
  readonly requirements = input<readonly string[] | undefined>([]);
  protected readonly steps = computed(() => (this.requirements() ?? []).filter((step) => step.trim() !== ''));
}

import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { categoryLabel, type Competition } from '@comp-pulse/shared-models';
import { TrackingToggle } from './tracking-toggle';
import { daysRemaining, endDateLabel, formatDate, formatPrize } from '../models/view';

@Component({
  selector: 'cp-competition-tiles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TrackingToggle],
  templateUrl: './competition-tiles.html',
  styleUrl: './competition-tiles.css',
})
export class CompetitionTiles {
  readonly competitions = input.required<readonly Competition[]>();
  readonly trackingRequested = output<string>();

  protected readonly cards = computed(() =>
    this.competitions().map((competition) => {
      const remaining = daysRemaining(competition.endDate);
      return {
        competition,
        category: categoryLabel(competition.category),
        endDate: formatDate(competition.endDate),
        endLabel: endDateLabel(competition.endDate),
        prize: formatPrize(competition.prizeValue),
        soon: remaining !== null && remaining >= 0 && remaining <= 3,
        closed: remaining !== null && remaining < 0,
      };
    }),
  );

  protected requestTracking(competitionId: string): void {
    this.trackingRequested.emit(competitionId);
  }
}

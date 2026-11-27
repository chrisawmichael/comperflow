import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { Competition } from '@comp-pulse/shared-models';
import { EntryQuestion } from './entry-question';
import { SiblingRoutes } from './sibling-routes';
import { TrackingToggle } from './tracking-toggle';
import { daysRemaining, endDateLabel, firstQuestion, formatDate, prizeSummary } from '../models/view';

@Component({
  selector: 'cp-competition-tiles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EntryQuestion, SiblingRoutes, TrackingToggle],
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
        entry: firstQuestion(competition),
        endDate: formatDate(competition.endDate),
        endLabel: endDateLabel(competition.endDate),
        prize: prizeSummary(competition.prizeValue, competition.prizeDescription),
        prizeEstimated: competition.prizeValue === null,
        soon: remaining !== null && remaining >= 0 && remaining <= 3,
        closed: remaining !== null && remaining < 0,
      };
    }),
  );

  protected requestTracking(competitionId: string): void {
    this.trackingRequested.emit(competitionId);
  }
}

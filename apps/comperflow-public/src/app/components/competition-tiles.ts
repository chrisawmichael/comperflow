import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { entryLinkTarget, type Competition } from '@comperflow/shared-models';
import { ClampedText } from './clamped-text';
import { EntryQuestion } from './entry-question';
import { EntryRequirements } from './entry-requirements';
import { SiblingRoutes } from './sibling-routes';
import { TrackingToggle } from './tracking-toggle';
import { daysRemaining, drawDateText, endDateLabel, formatDate, formatPrize } from '../models/view';

@Component({
  selector: 'cf-competition-tiles',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClampedText, EntryQuestion, EntryRequirements, RouterLink, SiblingRoutes, TrackingToggle],
  templateUrl: './competition-tiles.html',
  styleUrl: './competition-tiles.css',
})
export class CompetitionTiles {
  readonly competitions = input.required<readonly Competition[]>();
  /** Listings with a tracking change in flight: their control is disabled. */
  readonly pendingIds = input<readonly string[]>([]);
  readonly trackingRequested = output<string>();

  protected readonly linkTarget = entryLinkTarget;
  protected readonly cards = computed(() =>
    this.competitions().map((competition) => {
      const remaining = daysRemaining(competition.endDate);
      return {
        competition,
        endDate: formatDate(competition.endDate),
        draw: drawDateText(competition.drawDate),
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

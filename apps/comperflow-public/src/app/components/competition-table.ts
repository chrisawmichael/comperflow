import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { entryLinkTarget, isMailtoLink, type Competition, type CompetitionSort, type SortDirection, type TrackingState } from '@comperflow/shared-models';
import { tableKeyAction } from '../keyboard/table-keys';
import { ClampedText } from './clamped-text';
import { EntryQuestion } from './entry-question';
import { EntryRequirements } from './entry-requirements';
import { SiblingRoutes } from './sibling-routes';
import { TrackingToggle } from './tracking-toggle';
import { daysRemaining, drawDateText, endDateLabel, formatDate, formatPrize } from '../models/view';

@Component({
  selector: 'cf-competition-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClampedText, EntryQuestion, EntryRequirements, RouterLink, SiblingRoutes, TrackingToggle],
  templateUrl: './competition-table.html',
  styleUrl: './competition-table.css',
  host: {
    '(document:keydown)': 'onKeydown($event)',
  },
})
export class CompetitionTable {
  readonly competitions = input.required<readonly Competition[]>();
  /** Listings with a tracking change in flight: their control is disabled. */
  readonly pendingIds = input<readonly string[]>([]);
  readonly sort = input<CompetitionSort>('ending-soon');
  readonly sortDirection = input<SortDirection>('asc');
  readonly trackingRequested = output<string>();
  readonly sortRequested = output<CompetitionSort>();
  /** Keyboard E / I / U: set one tracking state directly. */
  readonly trackingSet = output<{ readonly competitionId: string; readonly state: TrackingState }>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** The row keyboard shortcuts act on; also the one row in the tab order. */
  protected readonly activeIndex = signal(0);
  protected readonly linkTarget = entryLinkTarget;

  constructor() {
    // Keep the active row inside the list when filters or a reload shrink it.
    effect(() => {
      const last = this.competitions().length - 1;
      if (this.activeIndex() > last) {
        this.activeIndex.set(Math.max(last, 0));
      }
    });
  }

  protected readonly rows = computed(() =>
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

  protected ariaSort(column: CompetitionSort): 'ascending' | 'descending' | 'none' {
    if (this.sort() !== column) {
      return 'none';
    }
    return this.sortDirection() === 'asc' ? 'ascending' : 'descending';
  }

  protected requestSort(column: CompetitionSort): void {
    this.sortRequested.emit(column);
  }

  protected activate(index: number): void {
    this.activeIndex.set(index);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const rows = this.rowElements();
    if (rows.length === 0) {
      return;
    }
    const active = document.activeElement;
    const insideTable = active instanceof Node && this.host.nativeElement.contains(active);
    const rowFocused = active instanceof HTMLElement && active.dataset['testid'] === 'competition-row';
    const action = tableKeyAction(event, rowFocused);
    if (!action) {
      return;
    }
    // J / K start navigation from anywhere; everything else, arrows included, needs focus in
    // the table so page scrolling and other controls keep working.
    const isLetterMove = action.kind === 'move' && (event.key === 'j' || event.key === 'J' || event.key === 'k' || event.key === 'K');
    if (!insideTable && !isLetterMove) {
      return;
    }
    event.preventDefault();
    const index = Math.min(this.activeIndex(), rows.length - 1);
    const competition = this.competitions()[index];
    switch (action.kind) {
      case 'move': {
        const next = insideTable ? Math.min(Math.max(index + action.step, 0), rows.length - 1) : index;
        this.activeIndex.set(next);
        rows[next].focus();
        rows[next].scrollIntoView?.({ block: 'nearest' });
        return;
      }
      case 'open':
        if (competition) {
          if (isMailtoLink(competition.url)) {
            window.location.href = competition.url;
          } else {
            window.open(competition.url, '_blank', 'noopener,noreferrer');
          }
        }
        return;
      case 'track':
        if (competition) {
          this.trackingSet.emit({ competitionId: competition.id, state: action.state });
        }
        return;
    }
  }

  private rowElements(): HTMLElement[] {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('tr[data-testid="competition-row"]'));
  }

  protected requestTracking(competitionId: string): void {
    this.trackingRequested.emit(competitionId);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CompetitionStore } from '../store/competition-store';
import { FilterChips } from './filter-chips';
import type { TrackingFilter, ViewMode } from '../models/view';

interface TrackingTab {
  readonly value: TrackingFilter;
  readonly label: string;
  readonly count: number;
}

@Component({
  selector: 'cp-filter-bar',
  imports: [FilterChips],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './filter-bar.html',
  styleUrl: './filter-bar.css',
})
export class FilterBar {
  protected readonly store = inject(CompetitionStore);

  protected readonly tabs = computed<readonly TrackingTab[]>(() => [
    { value: 'all', label: 'All', count: this.store.counts().all },
    { value: 'neutral', label: 'Neutral', count: this.store.counts().neutral },
    { value: 'entered', label: 'Entered', count: this.store.counts().entered },
    { value: 'ignored', label: 'Ignored', count: this.store.counts().ignored },
  ]);

  protected setSearch(event: Event): void {
    this.store.setSearch((event.target as HTMLInputElement).value);
  }


  protected setTracking(value: TrackingFilter): void {
    this.store.setTrackingFilter(value);
  }

  protected setView(mode: ViewMode): void {
    this.store.setViewMode(mode);
  }
}

import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { CompetitionStore, type ChipOption } from '../store/competition-store';
import { crossFadeResults } from '../results-cross-fade';
import { FilterChips } from './filter-chips';
import type { TrackingFilter, ViewMode } from '../models/view';

interface TrackingTab {
  readonly value: TrackingFilter;
  readonly label: string;
  readonly count: number;
}

const CHIP_HINT_KEY = 'cf-chip-hint-dismissed';
function names(options: readonly ChipOption[], state: 'include' | 'exclude'): string[] {
  return options.filter((option) => option.state === state).map((option) => option.label);
}
function joinOr(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`;
}
function joinAnd(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
@Component({
  selector: 'cf-filter-bar',
  imports: [FilterChips],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './filter-bar.html',
  styleUrl: './filter-bar.css',
})
export class FilterBar {
  protected readonly store = inject(CompetitionStore);
  private readonly injector = inject(Injector);
  protected readonly hintDismissed = signal(globalThis.localStorage?.getItem(CHIP_HINT_KEY) === 'true');
  /** Plain-words summary of the chip filters, e.g. "Showing Cash or Tech, via Gleam · Hiding Instagram". */
  protected readonly chipSummary = computed(() => {
    const labels = this.store.labelOptions();
    const routes = this.store.routeOptions();
    const routesShown = names(routes, 'include');
    const showing = [joinOr(names(labels, 'include')), routesShown.length > 0 ? `via ${joinOr(routesShown)}` : '']
      .filter(Boolean)
      .join(', ');
    const hiding = joinAnd([...names(labels, 'exclude'), ...names(routes, 'exclude')]);
    return [showing ? `Showing ${showing}` : '', hiding ? `Hiding ${hiding}` : ''].filter(Boolean).join(' · ');
  });
  protected dismissHint(): void {
    this.hintDismissed.set(true);
    globalThis.localStorage?.setItem(CHIP_HINT_KEY, 'true');
  }

  protected readonly tabs = computed<readonly TrackingTab[]>(() => [
    { value: 'all', label: 'All', count: this.store.counts().all },
    { value: 'neutral', label: 'Unmarked', count: this.store.counts().neutral },
    { value: 'entered', label: 'Entered', count: this.store.counts().entered },
    { value: 'ignored', label: 'Ignored', count: this.store.counts().ignored },
  ]);

  protected setSearch(event: Event): void {
    this.store.setSearch((event.target as HTMLInputElement).value);
  }

  /** Enter or leaving the box sends what was typed without waiting for the debounce. */
  protected flushSearch(): void {
    this.store.flushFilters();
  }


  protected setTracking(value: TrackingFilter): void {
    this.store.setTrackingFilter(value);
  }

  protected setView(mode: ViewMode): void {
    if (mode === this.store.viewMode()) {
      return;
    }
    crossFadeResults(() => this.store.setViewMode(mode), this.injector);
  }
}

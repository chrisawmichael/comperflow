import type {
  Competition,
  CompetitionCategory,
  CompetitionSort,
  TrackingState,
} from '@comp-pulse/shared-models';
import { categoryLabel, isCompetitionCategory } from '@comp-pulse/shared-models';

export type ViewMode = 'table' | 'tiles';
export type TrackingFilter = TrackingState | 'all';
export type CategoryFilter = CompetitionCategory | 'all';

export interface CompetitionsFilters {
  readonly search: string;
  readonly category: CategoryFilter;
  readonly tracking: TrackingFilter;
  readonly sort: CompetitionSort;
}

const DAY_MS = 86_400_000;

export function filterCompetitions(
  items: readonly Competition[],
  filters: Pick<CompetitionsFilters, 'search' | 'category' | 'tracking'>,
): Competition[] {
  const search = filters.search.trim().toLowerCase();

  return items.filter((competition) => {
    if (filters.category !== 'all' && competition.category !== filters.category) {
      return false;
    }
    if (filters.tracking !== 'all' && competition.trackingState !== filters.tracking) {
      return false;
    }
    if (!search) {
      return true;
    }
    const haystack = [
      competition.title,
      competition.promoter,
      competition.description,
      categoryLabel(competition.category),
    ]
      .join(' ')
      .toLowerCase();
    return search.split(/\s+/).every((term) => haystack.includes(term));
  });
}

export function sortCompetitions(items: readonly Competition[], sort: CompetitionSort): Competition[] {
  const sorted = [...items];
  const byTitle = (a: Competition, b: Competition) => a.title.localeCompare(b.title, 'en-GB');

  switch (sort) {
    case 'ending-soon':
      sorted.sort((a, b) => {
        if (!a.endDate && !b.endDate) return byTitle(a, b);
        if (!a.endDate) return 1;
        if (!b.endDate) return -1;
        return a.endDate.localeCompare(b.endDate) || byTitle(a, b);
      });
      break;
    case 'newest':
      sorted.sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt) || byTitle(a, b));
      break;
    case 'prize-value':
      sorted.sort((a, b) => {
        if (a.prizeValue === null && b.prizeValue === null) return byTitle(a, b);
        if (a.prizeValue === null) return 1;
        if (b.prizeValue === null) return -1;
        return b.prizeValue - a.prizeValue || byTitle(a, b);
      });
      break;
    case 'title':
      sorted.sort(byTitle);
      break;
  }

  return sorted;
}

export function daysRemaining(endDate: string | null, today: Date = new Date()): number | null {
  if (!endDate) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endDate);
  if (!match) {
    return null;
  }
  const end = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((end - start) / DAY_MS);
}

export function endDateLabel(endDate: string | null, today: Date = new Date()): string {
  const days = daysRemaining(endDate, today);
  if (days === null) {
    return 'No closing date';
  }
  if (days < 0) {
    return 'Closed';
  }
  if (days === 0) {
    return 'Ends today';
  }
  if (days === 1) {
    return 'Ends tomorrow';
  }
  if (days <= 45) {
    return `Ends in ${days} days`;
  }
  return 'Over a month left';
}

export function formatDate(endDate: string | null): string {
  if (!endDate) {
    return '—';
  }
  const [year, month, day] = endDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatPrize(value: number | null): string {
  if (value === null) {
    return '—';
  }
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatRelativeTime(date: Date | null, now: Date = new Date()): string {
  if (!date) {
    return 'Not synced yet';
  }
  const seconds = Math.max(0, Math.round((now.getTime() - date.getTime()) / 1000));
  if (seconds < 10) return 'Synced just now';
  if (seconds < 60) return `Synced ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `Synced ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `Synced ${hours}h ago`;
}

export function parseCategory(value: string): CategoryFilter {
  return isCompetitionCategory(value) ? value : 'all';
}

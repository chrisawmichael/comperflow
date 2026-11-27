import type { Competition, EntryQuestion, TrackingState } from '@comp-pulse/shared-models';

export type ViewMode = 'table' | 'tiles';
export type TrackingFilter = TrackingState | 'all';

/** A chip is either required (include) or forbidden (exclude). Absent means no opinion. */
export type ChipState = 'include' | 'exclude';
export type ChipFilter = ReadonlyMap<string, ChipState>;
/** Click includes, right-click or the "−" control excludes. */
export type ChipGesture = 'include' | 'exclude';

export interface CompetitionsFilters {
  readonly search: string;
  /** Prize type: label slugs. */
  readonly labels: ChipFilter;
  /** Entry route: competition type slugs. */
  readonly routes: ChipFilter;
  readonly tracking: TrackingFilter;
}

const DAY_MS = 86_400_000;

/** The same gesture again clears the chip; the other gesture switches it. */
export function nextChipState(current: ChipState | undefined, gesture: ChipGesture): ChipState | null {
  return current === gesture ? null : gesture;
}

/**
 * A listing passes when it has none of the excluded values and, if anything is included,
 * at least one included value. Included values are OR-ed, so "Cars + Tech" means either.
 */
export function matchesChips(values: readonly string[], filter: ChipFilter): boolean {
  let hasInclude = false;
  let matchedInclude = false;
  for (const [value, state] of filter) {
    const present = values.includes(value);
    if (state === 'exclude' && present) {
      return false;
    }
    if (state === 'include') {
      hasInclude = true;
      matchedInclude ||= present;
    }
  }
  return !hasInclude || matchedInclude;
}

export function routeValues(competition: Competition): string[] {
  return competition.competitionType ? [competition.competitionType] : [];
}

export function filterCompetitions(items: readonly Competition[], filters: CompetitionsFilters): Competition[] {
  const search = filters.search.trim().toLowerCase();
  return items.filter((competition) => {
    if (!matchesChips(competition.labels.map((label) => label.slug), filters.labels)) {
      return false;
    }
    if (!matchesChips(routeValues(competition), filters.routes)) {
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
      competition.description,
      ...competition.labels.map((label) => `${label.name} ${label.slug}`),
    ]
      .join(' ')
      .toLowerCase();
    return search.split(/\s+/).every((term) => haystack.includes(term));
  });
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

/** Prize column text: the value when known, otherwise the prize description, otherwise a dash. */
export function prizeSummary(value: number | null, description: string | null | undefined): string {
  if (value !== null) {
    return formatPrize(value);
  }
  const text = description?.trim();
  return text ? text : '—';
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

/** The listing shows one question: the first question-kind entry, or null when there is none. */
export function firstQuestion(competition: Competition): EntryQuestion | null {
  return competition.entryQuestions.find((entry) => entry.kind === 'question') ?? null;
}

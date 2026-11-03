import type {
  Competition,
  CompetitionCategory,
  CompetitionStatus,
  DedupEvent,
  ReviewAction,
  ReviewOverrides,
} from '@comp-pulse/shared-models';

export interface ReviewDraft {
  readonly title: string;
  readonly promoter: string;
  readonly description: string;
  readonly url: string;
  readonly endDate: string;
  readonly category: CompetitionCategory;
  readonly prizeValue: string;
  readonly prizeDescription: string;
  readonly entryQuestion: string;
  readonly entryAnswer: string;
}

export type ReviewQueueFilter = CompetitionStatus | 'all';

export const QUEUE_FILTERS: readonly { value: ReviewQueueFilter; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'live', label: 'Live' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'archived', label: 'Archived' },
];

export function draftFromCompetition(competition: Competition): ReviewDraft {
  return {
    title: competition.title,
    promoter: competition.promoter === 'Unknown promoter' ? '' : competition.promoter,
    description: competition.description,
    url: competition.url,
    endDate: competition.endDate ?? '',
    category: competition.category,
    prizeValue: competition.prizeValue === null ? '' : String(competition.prizeValue),
    prizeDescription: competition.prizeDescription ?? '',
    entryQuestion: competition.entryQuestion ?? '',
    entryAnswer: competition.entryAnswer ?? '',
  };
}

export function overridesFromDraft(draft: ReviewDraft): ReviewOverrides {
  return {
    title: draft.title.trim() || undefined,
    promoter: draft.promoter.trim() || undefined,
    description: draft.description.trim(),
    url: draft.url.trim() || undefined,
    endDate: draft.endDate.trim() ? draft.endDate.trim() : null,
    category: draft.category,
    prizeValue: parsePrize(draft.prizeValue),
    prizeDescription: draft.prizeDescription.trim() || null,
    entryQuestion: draft.entryQuestion.trim() || null,
    entryAnswer: draft.entryAnswer.trim() || null,
  };
}

function parsePrize(value: string): number | null {
  const normalized = value.replace(/[£,\s]/g, '');
  if (!normalized) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** Returns the blocking issue for publishing, or null when the draft is publishable. */
export function publishIssue(draft: ReviewDraft | null): string | null {
  if (!draft) {
    return 'Select a listing to review.';
  }
  if (!draft.title.trim()) {
    return 'A title is required before publishing.';
  }
  if (!draft.url.trim()) {
    return 'An entry URL is required before publishing.';
  }
  if (!draft.endDate.trim()) {
    return 'An end date is required before publishing.';
  }
  if (!isIsoDate(draft.endDate.trim())) {
    return 'The end date must be a real calendar date in YYYY-MM-DD form.';
  }
  return null;
}

function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function availableActions(status: CompetitionStatus): readonly ReviewAction[] {
  switch (status) {
    case 'pending':
      return ['approve', 'reject'];
    case 'live':
      return ['reject', 'archive'];
    case 'rejected':
      return ['reopen'];
    case 'archived':
      return ['approve', 'reopen'];
  }
}

export function actionLabel(action: ReviewAction): string {
  switch (action) {
    case 'approve':
      return 'Approve & publish';
    case 'reject':
      return 'Reject';
    case 'archive':
      return 'Archive';
    case 'reopen':
      return 'Reopen for review';
  }
}

export function actionButtonStyle(action: ReviewAction): 'primary' | 'danger' | 'neutral' {
  if (action === 'approve') return 'primary';
  if (action === 'reject') return 'danger';
  return 'neutral';
}

export function statusLabel(status: CompetitionStatus): string {
  switch (status) {
    case 'pending':
      return 'Pending review';
    case 'live':
      return 'Live';
    case 'rejected':
      return 'Rejected';
    case 'archived':
      return 'Archived';
  }
}

export function formatPrize(value: number | null): string {
  if (value === null) {
    return '—';
  }
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatDate(value: string | null): string {
  if (!value) {
    return 'No closing date';
  }
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatDateTime(value: string | null): string {
  if (!value) {
    return 'Never';
  }
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function similarityLabel(value: number | null): string {
  return value === null ? 'Exact hash match' : `${Math.round(value * 100)}% similar`;
}

export function eventLabel(event: DedupEvent): string {
  const tier = event.tier === null ? 'new' : `tier ${event.tier}`;
  return `${event.decision} · ${tier}`;
}

/** Extracts the API's JSON error message before falling back to the HTTP failure text. */
export function apiErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const body = (error as { error?: unknown }).error;
    if (typeof body === 'object' && body !== null) {
      const nested = (body as { error?: unknown }).error;
      if (typeof nested === 'object' && nested !== null) {
        const message = (nested as { message?: unknown }).message;
        if (typeof message === 'string' && message) {
          return message;
        }
      }
    }
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) {
      return message;
    }
  }
  return 'The request failed. Check the API and database logs.';
}

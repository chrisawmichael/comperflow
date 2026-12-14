import type {
  Competition,
  CompetitionCapturePage,
  CompetitionCategory,
  CompetitionChannel,
  CompetitionForum,
  CompetitionLabel,
  CompetitionStatus,
  EntryFrequency,
  ReviewAction,
  ReviewOverrides,
  TermsFindings,
} from '@comperflow/shared-models';
import {
  COMPETITION_TYPE_SLUGS,
  ENTRY_FREQUENCY_OPTIONS,
  isCompetitionCategory,
} from '@comperflow/shared-models';
import { draftQuestions, questionsFromDraft, type DraftQuestion } from './entry-questions';

/** A yes/no/unknown choice held as text so the select can bind to it. */
export type TriState = '' | 'yes' | 'no';
export interface ReviewDraft {
  readonly title: string;
  readonly promoter: string;
  readonly description: string;
  readonly url: string;
  readonly termsUrl: string;
  /** A competition type slug, or empty when not set. */
  readonly competitionType: string;
  /** An entry frequency, or empty when not set. */
  readonly entryFrequency: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly drawDate: string;
  readonly winnersCount: string;
  readonly minAge: string;
  readonly eligibility: string;
  readonly purchaseRequired: TriState;
  readonly accountRequired: TriState;
  /** One requirement per line. */
  readonly entryRequirements: string;
  readonly labels: readonly CompetitionCategory[];
  readonly prizeValue: string;
  readonly prizeDescription: string;
  /** The model's suggested new label name; shown only while the draft carries the other label. */
  readonly suggestedLabel: string;
  readonly entryQuestions: readonly DraftQuestion[];
}

/** The draft fields held as plain text (everything except labels and questions). */
export type TextField = {
  [K in keyof ReviewDraft]: string extends ReviewDraft[K] ? K : never;
}[keyof ReviewDraft];
export type TriStateField = 'purchaseRequired' | 'accountRequired';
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
    promoter: competition.promoter ?? '',
    description: competition.description,
    url: competition.url,
    termsUrl: competition.termsUrl ?? '',
    competitionType: competition.competitionType ?? '',
    entryFrequency: competition.entryFrequency ?? '',
    startDate: competition.startDate ?? '',
    endDate: competition.endDate ?? '',
    drawDate: competition.drawDate ?? '',
    winnersCount: numberText(competition.winnersCount),
    minAge: numberText(competition.minAge),
    eligibility: competition.eligibility ?? '',
    purchaseRequired: triStateFromBoolean(competition.purchaseRequired),
    accountRequired: triStateFromBoolean(competition.accountRequired),
    entryRequirements: (competition.entryRequirements ?? []).join('\n'),
    labels: competition.labels.map((label) => label.slug).filter(isCompetitionCategory),
    prizeValue: competition.prizeValue === null ? '' : String(competition.prizeValue),
    prizeDescription: competition.prizeDescription ?? '',
    suggestedLabel: competition.suggestedLabel ?? '',
    entryQuestions: draftQuestions(competition.entryQuestions),
  };
}

export function overridesFromDraft(draft: ReviewDraft): ReviewOverrides {
  return {
    title: draft.title.trim() || undefined,
    promoter: draft.promoter.trim() || null,
    description: draft.description.trim(),
    url: draft.url.trim() || undefined,
    termsUrl: draft.termsUrl.trim() || null,
    competitionType: COMPETITION_TYPE_SLUGS.find((slug) => slug === draft.competitionType) ?? null,
    entryFrequency: entryFrequencyFrom(draft.entryFrequency),
    startDate: draft.startDate.trim() || null,
    endDate: draft.endDate.trim() ? draft.endDate.trim() : null,
    drawDate: draft.drawDate.trim() || null,
    winnersCount: parseWhole(draft.winnersCount),
    minAge: parseWhole(draft.minAge),
    eligibility: draft.eligibility.trim() || null,
    purchaseRequired: booleanFromTriState(draft.purchaseRequired),
    accountRequired: booleanFromTriState(draft.accountRequired),
    entryRequirements: requirementLines(draft.entryRequirements),
    labels: draft.labels,
    prizeValue: parsePrize(draft.prizeValue),
    prizeDescription: draft.prizeDescription.trim() || null,
    suggestedLabel: draft.labels.includes('other') ? draft.suggestedLabel.trim() || null : null,
    entryQuestions: questionsFromDraft(draft.entryQuestions),
  };
}

/** The tri-state a select reports; anything unknown means "not set". */
export function triStateFrom(value: string): TriState {
  return value === 'yes' || value === 'no' ? value : '';
}
/** True for an absolute http or https URL, the only kind the editor links to. */
export function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value.trim());
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
function numberText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value);
}
function triStateFromBoolean(value: boolean | null | undefined): TriState {
  return value === true ? 'yes' : value === false ? 'no' : '';
}
function booleanFromTriState(value: TriState): boolean | null {
  return value === 'yes' ? true : value === 'no' ? false : null;
}
const ENTRY_FREQUENCIES = Object.keys(ENTRY_FREQUENCY_OPTIONS) as EntryFrequency[];
function entryFrequencyFrom(value: string): EntryFrequency | null {
  return ENTRY_FREQUENCIES.find((frequency) => frequency === value) ?? null;
}
function parseWhole(value: string): number | null {
  const text = value.trim();
  return text ? Number(text) : null;
}
function requirementLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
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
  return detailIssue(draft);
}
const MAX_WINNERS = 100000;
const MAX_MIN_AGE = 120;
const MAX_REQUIREMENT_LINES = 8;
const MAX_REQUIREMENT_CHARS = 120;
const DATE_FIELDS: readonly { field: 'startDate' | 'endDate' | 'drawDate'; label: string }[] = [
  { field: 'startDate', label: 'start date' },
  { field: 'endDate', label: 'end date' },
  { field: 'drawDate', label: 'draw date' },
];
/** Returns what is wrong with a typed value in the draft, or null. Blocks every save, whatever the status. */
export function detailIssue(draft: ReviewDraft | null): string | null {
  if (!draft) {
    return null;
  }
  for (const { field, label } of DATE_FIELDS) {
    const value = draft[field].trim();
    if (value && !isIsoDate(value)) {
      return `The ${label} must be a real calendar date in YYYY-MM-DD form.`;
    }
  }
  if (!isWholeNumber(draft.winnersCount, MAX_WINNERS)) {
    return `Winners must be a whole number from 1 to ${MAX_WINNERS}.`;
  }
  if (!isWholeNumber(draft.minAge, MAX_MIN_AGE)) {
    return `Minimum age must be a whole number from 1 to ${MAX_MIN_AGE}.`;
  }
  const lines = requirementLines(draft.entryRequirements);
  if (lines.length > MAX_REQUIREMENT_LINES) {
    return `List at most ${MAX_REQUIREMENT_LINES} entry requirements.`;
  }
  if (lines.some((line) => line.length > MAX_REQUIREMENT_CHARS)) {
    return `Each entry requirement must be ${MAX_REQUIREMENT_CHARS} characters or fewer.`;
  }
  return null;
}
function isWholeNumber(value: string, max: number): boolean {
  const text = value.trim();
  if (!text) {
    return true;
  }
  const parsed = Number(text);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= max;
}
/** How many of the collapsed "More details" fields have a value. Entry requirements are not one: they sit in the main fields. */
export function moreDetailsCount(draft: ReviewDraft): number {
  return [
    draft.startDate.trim(),
    draft.drawDate.trim(),
    draft.winnersCount.trim(),
    draft.minAge.trim(),
    draft.eligibility.trim(),
    draft.purchaseRequired,
    draft.accountRequired,
  ].filter((value) => value !== '').length;
}
/** The tag shown beside a Known URL: why it belongs to the listing. */
export function channelOrigin(channel: CompetitionChannel): string {
  if (channel.mergeTier === 2) {
    return 'Merged · same promoter, closing date and similar title';
  }
  if (channel.mergeTier === 3) {
    return channel.mergeSimilarity === null
      ? 'Merged · similar title'
      : `Merged · similar title (${Math.round(channel.mergeSimilarity * 100)}%)`;
  }
  return 'Original';
}
/** One page a listing was captured from, as shown under "Captured from". */
export interface CapturedFromRow {
  readonly id: string;
  /** The forum name when the page is a known forum thread, else the model's page type. */
  readonly label: string;
  /** Capture time; null for a forum link with no capture report (captured before the spool). */
  readonly capturedAt: string | null;
  readonly url: string;
  readonly title: string;
}

/** A URL without its fragment or trailing slash, so `thread#latest` and `thread` compare equal. */
function pageKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
  } catch {
    return url.split('#')[0].replace(/\/+$/, '');
  }
}

/**
 * Capture pages and forum links describe the same thing when they share a URL, so they become one
 * row: the capture's time and link, with the forum's name. Forum links no capture matches follow.
 */
export function capturedFromRows(
  pages: readonly CompetitionCapturePage[],
  forums: readonly CompetitionForum[],
): CapturedFromRow[] {
  const forumByKey = new Map(forums.map((forum) => [pageKey(forum.threadUrl), forum]));
  const matched = new Set<string>();
  const rows: CapturedFromRow[] = pages.map((page) => {
    const forum = forumByKey.get(pageKey(page.pageUrl));
    if (forum) {
      matched.add(forum.id);
    }
    return {
      id: page.id,
      label: forum?.forumName ?? page.pageType ?? 'page',
      capturedAt: page.capturedAt,
      url: page.pageUrl,
      title: page.pageTitle || forum?.threadTitle || page.pageUrl,
    };
  });
  for (const forum of forums) {
    if (!matched.has(forum.id)) {
      rows.push({
        id: forum.id,
        label: forum.forumName,
        capturedAt: null,
        url: forum.threadUrl,
        title: forum.threadTitle || forum.threadUrl,
      });
    }
  }
  return rows;
}

export type TermsField = keyof TermsFindings;
export interface TermsRow {
  readonly field: TermsField;
  readonly label: string;
  /** What the draft holds now, as shown to the reviewer. */
  readonly current: string;
  /** What the terms state, as shown to the reviewer. */
  readonly suggested: string;
}
const TERMS_FIELD_LABELS: Record<TermsField, string> = {
  endDate: 'Closing date',
  drawDate: 'Draw date',
  startDate: 'Start date',
  winnersCount: 'Winners',
  minAge: 'Minimum age',
  eligibility: 'Eligibility',
  purchaseRequired: 'Purchase required',
  accountRequired: 'Account required',
  entryRequirements: 'Entry requirements',
  entryFrequency: 'Entry frequency',
  prizeValue: 'Prize value',
  promoter: 'Promoter',
};
export const TERMS_FIELDS = Object.keys(TERMS_FIELD_LABELS) as TermsField[];
/** The finding in the draft's string form, or null when the terms say nothing about the field. */
function findingText(field: TermsField, findings: TermsFindings): string | null {
  switch (field) {
    case 'purchaseRequired':
    case 'accountRequired': {
      const value = findings[field];
      return value === null ? null : value ? 'yes' : 'no';
    }
    case 'entryRequirements':
      return findings.entryRequirements.length > 0 ? findings.entryRequirements.join('\n') : null;
    case 'winnersCount':
    case 'minAge':
    case 'prizeValue': {
      const value = findings[field];
      return value === null ? null : String(value);
    }
    case 'endDate':
    case 'drawDate':
    case 'startDate':
    case 'eligibility':
    case 'entryFrequency':
    case 'promoter':
      return findings[field];
  }
}
function displayValue(field: TermsField, value: string): string {
  if (!value.trim()) {
    return 'Not set';
  }
  if (field === 'purchaseRequired' || field === 'accountRequired') {
    return value === 'yes' ? 'Yes' : 'No';
  }
  if (field === 'entryFrequency') {
    const frequency = entryFrequencyFrom(value);
    return frequency === null ? value : ENTRY_FREQUENCY_OPTIONS[frequency];
  }
  if (field === 'prizeValue') {
    return formatPrize(parsePrize(value));
  }
  if (field === 'endDate' || field === 'drawDate' || field === 'startDate') {
    return isIsoDate(value) ? formatDate(value) : value;
  }
  return value;
}
function sameValue(field: TermsField, current: string, suggested: string): boolean {
  if (field === 'prizeValue') {
    return parsePrize(current) === parsePrize(suggested);
  }
  if (field === 'entryRequirements') {
    return requirementLines(current).join('\n') === requirementLines(suggested).join('\n');
  }
  return current.trim() === suggested.trim();
}
/** One row per field where the terms state something different from the draft. */
export function termsRows(findings: TermsFindings, draft: ReviewDraft): TermsRow[] {
  const rows: TermsRow[] = [];
  for (const field of TERMS_FIELDS) {
    const suggested = findingText(field, findings);
    if (suggested === null || sameValue(field, draft[field], suggested)) {
      continue;
    }
    rows.push({
      field,
      label: TERMS_FIELD_LABELS[field],
      current: displayValue(field, draft[field]),
      suggested: displayValue(field, suggested),
    });
  }
  return rows;
}
/** The draft with one finding applied. Unchanged when the terms say nothing about the field. */
export function applyFinding(draft: ReviewDraft, field: TermsField, findings: TermsFindings): ReviewDraft {
  const value = findingText(field, findings);
  return value === null ? draft : { ...draft, [field]: value };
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

/** The queue's labels as one comma-separated line, so they read as a list rather than columns. */
export function formatLabels(labels: readonly CompetitionLabel[]): string {
  return labels.map((label) => label.name).join(', ');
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


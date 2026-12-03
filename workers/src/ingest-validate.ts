/**
 * Validation for POST /api/ingest/drafts. Only the allow-listed draft keys reach the
 * database function, so no client field (status, competitionStatus, ...) can
 * change how a draft is stored: new listings always start as pending.
 */
import { COMPETITION_LABELS, EMBEDDING_DIMENSIONS, type IngestForumLink } from '@comperflow/shared-models';
import { ApiHttpError } from './http-kit';

/** Every `ExtractedCompetitionDraft` key; anything else a client sends is dropped. */
const DRAFT_KEYS = [
  'title',
  'promoter',
  'description',
  'url',
  'competitionType',
  'startDate',
  'drawDate',
  'winnersCount',
  'minAge',
  'eligibility',
  'purchaseRequired',
  'accountRequired',
  'entryRequirements',
  'termsUrl',
  'endDate',
  'labels',
  'entryFrequency',
  'prizeValue',
  'prizeDescription',
  'suggestedLabel',
  'entryQuestions',
] as const;

const LABEL_VALUES = new Set<string>(COMPETITION_LABELS.map((option) => option.value));

export interface SanitizedIngestPayload extends Record<string, unknown> {
  readonly source: string;
  readonly sourceId?: string;
  readonly draft: Record<string, unknown>;
  readonly embedding: readonly number[] | null;
  readonly forum?: IngestForumLink;
}

const invalid = (message: string): ApiHttpError => new ApiHttpError(400, 'invalid_request', message);

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

function validateForum(raw: unknown): IngestForumLink | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid('"forum" must be an object');
  }
  const { slug, name, threadUrl, threadTitle } = raw as Record<string, unknown>;
  if (!nonEmptyString(slug) || !nonEmptyString(name) || !nonEmptyString(threadUrl)) {
    throw invalid('"forum.slug", "forum.name" and "forum.threadUrl" are required');
  }
  if (threadTitle !== undefined && threadTitle !== null && typeof threadTitle !== 'string') {
    throw invalid('"forum.threadTitle" must be a string');
  }
  return { slug, name, threadUrl, ...(typeof threadTitle === 'string' ? { threadTitle } : {}) };
}

export function validateIngestRequest(body: Record<string, unknown>): SanitizedIngestPayload {
  const rawDraft = body['draft'];
  if (typeof rawDraft !== 'object' || rawDraft === null || Array.isArray(rawDraft)) {
    throw invalid('"draft" must be an object');
  }
  const draft: Record<string, unknown> = {};
  for (const key of DRAFT_KEYS) {
    if (key in rawDraft) {
      draft[key] = (rawDraft as Record<string, unknown>)[key];
    }
  }

  if (typeof draft['title'] !== 'string' || draft['title'].trim() === '') {
    throw invalid('"draft.title" is required');
  }
  if (typeof draft['url'] !== 'string') {
    throw invalid('"draft.url" must be a string');
  }
  if (!Array.isArray(draft['entryQuestions'])) {
    throw invalid('"draft.entryQuestions" must be an array');
  }
  const labels = draft['labels'];
  if (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string' || !LABEL_VALUES.has(label))) {
    throw invalid('"draft.labels" must be an array of known labels');
  }

  const source = body['source'];
  if (typeof source !== 'string' || source.trim() === '') {
    throw invalid('"source" is required');
  }
  const sourceId = body['sourceId'];
  if (sourceId !== undefined && sourceId !== null && typeof sourceId !== 'string') {
    throw invalid('"sourceId" must be a string');
  }

  const embedding = body['embedding'] ?? null;
  if (embedding !== null) {
    if (
      !Array.isArray(embedding) ||
      embedding.length !== EMBEDDING_DIMENSIONS ||
      embedding.some((value) => typeof value !== 'number' || !Number.isFinite(value))
    ) {
      throw invalid(`"embedding" must be null or ${EMBEDDING_DIMENSIONS} finite numbers`);
    }
  }

  const forum = validateForum(body['forum']);
  return {
    source,
    ...(typeof sourceId === 'string' ? { sourceId } : {}),
    draft,
    embedding: embedding as readonly number[] | null,
    ...(forum ? { forum } : {}),
  };
}

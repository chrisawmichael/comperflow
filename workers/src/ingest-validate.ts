/**
 * Validation for POST /api/ingest/drafts. Only the whitelisted keys reach the
 * database function, so no client field (status, competitionStatus, ...) can
 * change how a draft is stored: new listings always start as pending.
 */
import { createHash } from 'node:crypto';
import { COMPETITION_LABELS, EMBEDDING_DIMENSIONS } from '@comp-pulse/shared-models';
import { tryCanonicalizeUrl } from '@comp-pulse/ingest-core';
import { ApiHttpError } from './http-kit';

const FORBIDDEN_DRAFT_KEYS = ['status', 'competitionStatus', 'id', 'competitionId'];
const LABEL_VALUES = new Set<string>(COMPETITION_LABELS.map((option) => option.value));

export interface SanitizedIngestPayload extends Record<string, unknown> {
  readonly source: string;
  readonly sourceId?: string;
  readonly draft: Record<string, unknown>;
  readonly embedding: readonly number[] | null;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * Idempotency key of a draft: SHA-256 hex of its canonical URL, or, when the URL
 * does not canonicalize, of lowercase `title|promoter`. Shared with capture-api.
 */
export function ingestIdempotencyKey(draft: { url: string; title: string; promoter?: string | null }): string {
  const canonical = tryCanonicalizeUrl(draft.url);
  if (canonical) {
    return sha256(canonical);
  }
  return sha256(`${draft.title}|${draft.promoter ?? ''}`.toLowerCase());
}

const invalid = (message: string): ApiHttpError => new ApiHttpError(400, 'invalid_request', message);

export function validateIngestRequest(
  body: Record<string, unknown>,
  idempotencyKey: string | undefined,
): SanitizedIngestPayload {
  const rawDraft = body['draft'];
  if (typeof rawDraft !== 'object' || rawDraft === null || Array.isArray(rawDraft)) {
    throw invalid('"draft" must be an object');
  }
  const draft: Record<string, unknown> = { ...(rawDraft as Record<string, unknown>) };
  for (const key of FORBIDDEN_DRAFT_KEYS) {
    delete draft[key];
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

  if (idempotencyKey !== undefined) {
    const expected = ingestIdempotencyKey({
      url: draft['url'],
      title: draft['title'],
      promoter: typeof draft['promoter'] === 'string' ? draft['promoter'] : null,
    });
    if (idempotencyKey !== expected) {
      throw invalid('Idempotency-Key does not match the draft');
    }
  }

  return {
    source,
    ...(typeof sourceId === 'string' ? { sourceId } : {}),
    draft,
    embedding: embedding as readonly number[] | null,
  };
}

import { SEMANTIC_DUPLICATE_THRESHOLD } from '@comp-pulse/shared-models';
import type { DedupTier } from '@comp-pulse/shared-models';

export const DEDUP_TIER_LABELS: Readonly<Record<DedupTier, string>> = {
  1: 'Deterministic URL hash',
  2: 'Composite promoter + end date',
  3: 'Semantic vector clustering',
};

export interface Tier1Fingerprint {
  readonly canonicalUrl: string;
  readonly urlHash: string;
}

/**
 * Cosine similarity as reported by pgvector (`1 - (a <=> b)`), with the
 * threshold decision made in one place so the worker and the database agree.
 */
export function classifySimilarity(
  similarity: number | null | undefined,
  threshold: number = SEMANTIC_DUPLICATE_THRESHOLD,
): 'duplicate' | 'distinct' {
  if (similarity === null || similarity === undefined || Number.isNaN(similarity)) {
    return 'distinct';
  }
  return similarity >= threshold ? 'duplicate' : 'distinct';
}

export function isSemanticDuplicate(similarity: number, threshold = SEMANTIC_DUPLICATE_THRESHOLD): boolean {
  return classifySimilarity(similarity, threshold) === 'duplicate';
}

/** Human-readable summary of a funnel outcome, shared by worker logs and the backoffice. */
export function describeDedup(tier: DedupTier | null): string {
  return tier === null ? 'New listing' : DEDUP_TIER_LABELS[tier];
}

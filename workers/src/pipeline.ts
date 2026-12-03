import type {
  Embedding,
  ExtractedCompetitionDraft,
  IngestBatchReport,
  IngestCompetitionPayload,
  IngestCompetitionResponse,
  IngestResult,
  RawCompetitionPost,
} from '@comperflow/shared-models';
import { buildEmbeddingInput } from './extract';

export interface IngestDependencies {
  extract(post: RawCompetitionPost): Promise<ExtractedCompetitionDraft>;
  embed(draft: ExtractedCompetitionDraft): Promise<Embedding>;
  ingest(payload: IngestCompetitionPayload): Promise<IngestCompetitionResponse>;
  onWarning?(message: string, post: RawCompetitionPost): void;
}

export interface IngestOptions {
  /** Cap the number of posts processed in one run (useful for smoke tests). */
  readonly limit?: number;
}

/**
 * Runs every post through extraction, embedding and the database funnel.
 * A single bad post never aborts the batch: failures are reported per item.
 */
export async function ingestPosts(
  posts: readonly RawCompetitionPost[],
  deps: IngestDependencies,
  options: IngestOptions = {},
): Promise<IngestBatchReport> {
  const batch = options.limit === undefined ? posts : posts.slice(0, Math.max(options.limit, 0));
  const results: IngestResult[] = [];
  const errors: { sourceId: string; message: string }[] = [];
  let failed = 0;

  for (const post of batch) {
    try {
      const draft = await deps.extract(post);

      let embedding: Embedding | null = null;
      try {
        embedding = await deps.embed(draft);
      } catch (error) {
        deps.onWarning?.(
          `Embedding failed, storing listing without semantic fingerprint: ${
            error instanceof Error ? error.message : String(error)
          }`,
          post,
        );
      }

      const response = await deps.ingest({
        sourceId: post.sourceId,
        source: post.source,
        draft,
        embedding,
      });

      results.push({
        competitionId: response.competitionId,
        decision: response.decision,
        tier: response.tier,
        similarity: response.similarity,
        channelAppended: response.channelAppended,
      });
    } catch (error) {
      failed += 1;
      errors.push({
        sourceId: post.sourceId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    processed: batch.length,
    inserted: results.filter((result) => result.decision === 'inserted').length,
    merged: results.filter((result) => result.decision === 'merged').length,
    duplicates: results.filter((result) => result.decision === 'duplicate').length,
    failed,
    results,
    errors,
  };
}

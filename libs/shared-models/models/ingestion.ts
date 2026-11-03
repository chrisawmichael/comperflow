import type { Competition, CompetitionCategory, EntryFrequency } from './competition';

/** A raw scraped post handed to the extraction worker. */
export interface RawCompetitionPost {
  readonly sourceId: string;
  readonly source: string;
  readonly url: string;
  readonly title: string;
  readonly body?: string;
  readonly postedAt?: string;
}

/** The structured listing an LLM extraction is expected to produce. */
export interface ExtractedCompetitionDraft {
  readonly title: string;
  readonly promoter?: string;
  readonly description: string;
  readonly url: string;
  readonly endDate: string | null;
  readonly category: CompetitionCategory;
  readonly entryFrequency: EntryFrequency | null;
  readonly prizeValue: number | null;
  readonly prizeDescription: string | null;
  readonly entryQuestion: string | null;
  readonly entryAnswer: string | null;
}

/** 768-dimension vector produced by `nomic-embed-text`. */
export type Embedding = readonly number[];

export type DedupTier = 1 | 2 | 3;

export type IngestDecision = 'inserted' | 'merged' | 'duplicate';

export interface IngestResult {
  readonly competitionId: string;
  readonly decision: IngestDecision;
  readonly tier: DedupTier | null;
  readonly similarity: number | null;
  readonly channelAppended: boolean;
}

export interface IngestBatchReport {
  readonly processed: number;
  readonly inserted: number;
  readonly merged: number;
  readonly duplicates: number;
  readonly failed: number;
  readonly results: readonly IngestResult[];
  readonly errors: readonly { sourceId: string; message: string }[];
}

export interface DedupEvent {
  readonly id: number;
  readonly sourceId: string | null;
  readonly incomingUrl: string;
  readonly canonicalUrl: string;
  readonly tier: DedupTier | null;
  readonly decision: IngestDecision;
  readonly competitionId: string | null;
  readonly similarity: number | null;
  readonly createdAt: string;
}

/** Payload accepted by the `api_ingest_competition` Postgres function. */
export interface IngestCompetitionPayload {
  readonly sourceId?: string;
  readonly source: string;
  readonly draft: ExtractedCompetitionDraft;
  readonly embedding?: Embedding | null;
}

/** Payload returned by the ingestion function; mirrors `IngestResult`. */
export interface IngestCompetitionResponse extends IngestResult {
  readonly competition: Competition | null;
}

import type { Competition, CompetitionCategory, EntryFrequency, EntryQuestion } from './competition';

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
  /** The organisation running the competition. Used by the Tier 2 dedup rule. */
  readonly promoter?: string | null;
  readonly description: string;
  readonly url: string;
  /** How the competition is entered (see COMPETITION_TYPE_SLUGS). */
  readonly competitionType?: string | null;
  /** ISO date the competition opens, when stated. */
  readonly startDate?: string | null;
  /** ISO date the winner is drawn or announced, when stated. */
  readonly drawDate?: string | null;
  readonly winnersCount?: number | null;
  /** Minimum entrant age in years, e.g. 18. */
  readonly minAge?: number | null;
  /** Who may enter, in the page's own terms, e.g. "UK residents only". */
  readonly eligibility?: string | null;
  /** True when a purchase is needed to enter, false when stated free, null when unknown. */
  readonly purchaseRequired?: boolean | null;
  /** True when entrants must sign up or log in. */
  readonly accountRequired?: boolean | null;
  /** Short actions needed to enter, e.g. "Follow @brand", "Tag a friend". */
  readonly entryRequirements?: readonly string[];
  /** Link to the terms and conditions, when the page gives one. */
  readonly termsUrl?: string | null;
  readonly endDate: string | null;
  readonly labels: readonly CompetitionCategory[];
  readonly entryFrequency: EntryFrequency | null;
  readonly prizeValue: number | null;
  readonly prizeDescription: string | null;
  /** Category name the model proposes when no label fits; only meaningful with the `other` label. */
  readonly suggestedLabel?: string | null;
  readonly entryQuestions: readonly EntryQuestion[];
}

/** 768-dimension vector produced by `nomic-embed-text`. */
export type Embedding = readonly number[];

/** 1 = canonical URL hash, 2 = same promoter + end date, 3 = semantic similarity. */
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

/** Payload accepted by the `api_ingest_competition` Postgres function. */
export interface IngestCompetitionPayload {
  readonly sourceId?: string;
  readonly source: string;
  readonly draft: ExtractedCompetitionDraft;
  readonly embedding?: Embedding | null;
  /** Forum thread the draft came from; the function links it to the listing in the same call. */
  readonly forum?: IngestForumLink;
}

export interface IngestForumLink {
  readonly slug: string;
  readonly name: string;
  readonly threadUrl: string;
  readonly threadTitle?: string;
}

/** Payload returned by the ingestion function; mirrors `IngestResult`. */
export interface IngestCompetitionResponse extends IngestResult {
  readonly competition: Competition | null;
  /** Names of the fields filled on a matched listing; empty for a new one. */
  readonly filled?: readonly string[];
}

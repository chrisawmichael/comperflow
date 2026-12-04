import type { CompetitionStatus, EntryQuestion } from './competition';
import type { DedupTier, IngestDecision } from './ingestion';

/**
 * What a captured page turned out to be. The classifier decides this before any
 * record is written, so a forum thread is parsed into listings while a plain
 * article is rejected instead of becoming a bogus competition.
 */
export type CapturePageType = 'competition' | 'forum' | 'other';

/** The document the extension sends: URL plus its readable text and markup. */
export interface CapturedPage {
  readonly url: string;
  readonly title: string;
  readonly text: string;
  /** Outer HTML, already capped by the content script. Used for page structure. */
  readonly html?: string;
  readonly capturedAt?: string;
  /** True when the page text was longer than MAX_CAPTURE_TEXT_CHARS and the rest was not read. */
  readonly textTruncated?: boolean;
  /**
   * Frames on the page that could not be read: sandboxed or blank ones, or ones that did not
   * answer in time. Whatever they held is missing from `text`.
   */
  readonly framesUnread?: number;
}

export interface CaptureForum {
  readonly slug: string;
  readonly name: string;
}

/** One listing the capture produced, with the funnel decision that placed it. */
export interface CapturedListing {
  /** Null while the listing is `queued`: ingest-api has not stored it yet. */
  readonly competitionId: string | null;
  readonly title: string;
  /** The competition's own entry URL as extracted from the page (not the page the capture came from). */
  readonly url: string;
  /** `queued` means ingest-api was unreachable; the draft is saved and will be delivered later. */
  readonly decision: IngestDecision | 'queued';
  readonly tier: DedupTier | null;
  readonly similarity: number | null;
  readonly channelAppended: boolean;
  readonly status: CompetitionStatus;
  /**
   * Fields this capture filled in on an existing listing that was missing them
   * (camelCase, for example `entryQuestion`). Always empty for a new listing.
   */
  readonly filled: readonly string[];
  /** True when the listing's terms and conditions were read and used for enrichment. */
  readonly termsRead: boolean;
}

export interface CaptureResult {
  readonly pageType: CapturePageType;
  /** The model's explanation of the classification: who published the page and where people enter. */
  readonly reason: string;
  /** Signs the model saw that the page is a forum or discussion page (empty when it saw none). */
  readonly forumSignals: readonly string[];
  readonly forum: CaptureForum | null;
  readonly captured: readonly CapturedListing[];
  /** Listings the model proposed but that had no usable title or URL. */
  readonly skipped: number;
  readonly errors: readonly string[];
  /**
   * Plain-language notices that part of the page was not captured, and why (page text cut at the
   * character limit, more competitions than one capture keeps). Empty when nothing was left out.
   */
  readonly warnings: readonly string[];
}

export type EntryStatus = 'ready-to-submit' | 'submitted' | 'blocked' | 'no-form' | 'failed';

export interface EntryStep {
  readonly step: number;
  readonly action: string;
  readonly target: string | null;
  readonly value: string | null;
  readonly reason: string;
}

export interface EntryResult {
  readonly status: EntryStatus;
  readonly message: string;
  readonly steps: readonly EntryStep[];
  readonly finalUrl: string | null;
}

export type ExtensionJobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

/** Polled by the extension panel until `status` is terminal. */
export interface ExtensionJobSnapshot {
  readonly id: string;
  readonly kind: 'capture' | 'enter';
  readonly status: ExtensionJobStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly result: CaptureResult | EntryResult | null;
  readonly error: string | null;
}

export interface CaptureRequest {
  readonly url: string;
  readonly title: string;
  readonly text: string;
  readonly html?: string;
  /** Set by the extension when the page text was cut at MAX_CAPTURE_TEXT_CHARS. */
  readonly textTruncated?: boolean;
  /** Frames the extension could not read; the capture reports them as left out. */
  readonly framesUnread?: number;
}

export interface EnterRequest {
  readonly url: string;
  readonly competitionId?: string;
  readonly title?: string;
  readonly entryQuestions?: readonly EntryQuestion[];
}

/** Longest page body accepted for analysis; keeps a huge DOM inside the context window. */
export const MAX_CAPTURE_TEXT_CHARS = 60_000;

/** Longest markup the extension is allowed to upload. */
export const MAX_CAPTURE_HTML_CHARS = 400_000;

/** Ceiling on listings a single forum-thread capture may create. */
export const MAX_CAPTURED_LISTINGS = 40;

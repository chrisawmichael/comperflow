import type { CapturePageType } from './extension';
/** Capture spool report: one row per page the extension sent, from receipt to done or failed. */
export type CaptureStatus = 'pending' | 'processing' | 'done' | 'failed';

/** One listing found on a captured page. `url` is the competition's own entry link. */
export interface CaptureListingRef {
  readonly competitionId: string | null;
  readonly title: string;
  readonly url: string;
  readonly decision: string;
}

/** What capture-api reports to ingest-api on every state change. */
export interface CaptureReportEvent {
  /** How the model classified the page; null until the capture has been processed. */
  readonly pageType: CapturePageType | null;
  /** The model's reason for that classification; null until processed. */
  readonly pageReason: string | null;
  /** Signs the model saw that the page is a forum or discussion page; empty until processed. */
  readonly pageSignals: readonly string[];
  readonly id: string;
  /** The page the capture was taken from (a forum thread, say). */
  readonly pageUrl: string;
  readonly pageTitle: string;
  /** The first listing's own entry URL; null when the capture produced none. Can differ from pageUrl. */
  readonly entryUrl: string | null;
  readonly capturedAt: string;
  readonly status: CaptureStatus;
  readonly attempts: number;
  readonly error: string | null;
  readonly competitions: readonly CaptureListingRef[];
  readonly warnings: readonly string[];
  /** Page text, sent for failed captures so the page can be inspected later. */
  readonly pageText?: string | null;
  readonly updatedAt: string;
}

/** A report row as listed in the backoffice (no page text). */
export interface CaptureReport extends Omit<CaptureReportEvent, 'pageText'> {
  readonly createdAt: string;
  readonly hasPageText: boolean;
}

export interface CaptureCounts {
  readonly pending: number;
  readonly processing: number;
  readonly done: number;
  readonly failed: number;
}

export interface ReviewCapturesRequest {
  readonly status?: CaptureStatus | 'all';
  readonly limit?: number;
  readonly offset?: number;
}

export interface ReviewCapturesResponse {
  readonly items: readonly CaptureReport[];
  readonly total: number;
  /** Always over the whole table, whatever the filter. */
  readonly counts: CaptureCounts;
}

/** One page a listing was captured from (from capture_reports, set from the tab, not by the model). */
export interface CompetitionCapturePage {
  readonly id: string;
  readonly pageUrl: string;
  readonly pageTitle: string;
  readonly pageType: CapturePageType | null;
  readonly status: CaptureStatus;
  readonly capturedAt: string;
}

export interface CompetitionCapturesResponse {
  readonly items: readonly CompetitionCapturePage[];
}

export interface CapturePageResponse {
  readonly id: string;
  readonly pageUrl: string;
  readonly pageTitle: string;
  readonly pageText: string | null;
}

/** capture-api's answer to POST /api/extension/capture. */
export interface CaptureReceipt {
  readonly captureId: string;
  readonly status: 'received';
}

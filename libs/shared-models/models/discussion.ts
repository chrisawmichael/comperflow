import type { CompetitionStatus } from './competition';

/** Matches the limit in api_add_comment. */
export const MAX_COMMENT_LENGTH = 2000;

export interface AddCommentRequest {
  readonly competitionId: string;
  readonly content: string;
  readonly parentId?: string | null;
}

/** The reasons the report form offers; the values match the table's CHECK constraint. */
export const REPORT_REASONS = [
  { value: 'wrong-prize', label: 'Wrong prize or description' },
  { value: 'dead-link', label: 'The entry link does not work' },
  { value: 'wrong-end-date', label: 'Wrong closing date' },
  { value: 'duplicate', label: 'Duplicate listing' },
  { value: 'spam', label: 'Spam, or not a competition' },
  { value: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['value'];
export type ReportStatus = 'open' | 'resolved' | 'dismissed';

/** Matches the trim in api_report_competition. */
export const MAX_REPORT_NOTE_LENGTH = 500;

export interface ReportCompetitionRequest {
  readonly competitionId: string;
  readonly reason: ReportReason;
  readonly note?: string | null;
}

/** What POST /api/reports returns. */
export interface ReportCompetitionResponse {
  readonly id: string;
  readonly competitionId: string;
  readonly reason: ReportReason;
  readonly note: string | null;
  readonly status: ReportStatus;
  readonly createdAt: string;
}

/** One row of the backoffice report queue. */
export interface ReportedCompetition {
  readonly id: string;
  readonly competitionId: string;
  readonly competitionTitle: string;
  readonly competitionUrl: string;
  readonly competitionStatus: CompetitionStatus;
  readonly reason: ReportReason;
  readonly note: string | null;
  readonly status: ReportStatus;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly reporterName: string | null;
}

export interface ReviewReportsRequest {
  readonly status?: ReportStatus | 'all';
  readonly limit?: number;
  readonly offset?: number;
}

export interface ReviewReportsResponse {
  readonly items: readonly ReportedCompetition[];
  readonly total: number;
}

export interface ResolveReportRequest {
  readonly reportId: string;
  readonly status: ReportStatus;
}

export interface ResolveReportResponse {
  readonly id: string;
  readonly status: ReportStatus;
  readonly resolvedAt: string | null;
}

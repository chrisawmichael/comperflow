import type { Competition, CompetitionChannel, CompetitionCategory, CompetitionStatus } from './competition';
import type { DedupEvent } from './ingestion';
import type { TrackingCounts, TrackingState } from './tracking';

export type CompetitionSort = 'ending-soon' | 'newest' | 'prize-value' | 'title';

export const COMPETITION_SORTS: readonly { value: CompetitionSort; label: string }[] = [
  { value: 'ending-soon', label: 'Ending soon' },
  { value: 'newest', label: 'Newest first' },
  { value: 'prize-value', label: 'Biggest prize' },
  { value: 'title', label: 'A–Z' },
] as const;

export interface ListCompetitionsRequest {
  readonly userId: string;
  readonly search?: string;
  readonly category?: CompetitionCategory | 'all';
  readonly trackingState?: TrackingState | 'all';
  readonly sort?: CompetitionSort;
  readonly includeEnded?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface CategoryFacet {
  readonly category: CompetitionCategory;
  readonly count: number;
}

export interface ListCompetitionsResponse {
  readonly items: Competition[];
  readonly total: number;
  readonly counts: TrackingCounts;
  readonly categoryFacets: CategoryFacet[];
}

export interface SetTrackingRequest {
  readonly userId: string;
  readonly competitionId: string;
  readonly state: TrackingState;
}

export interface SetTrackingResponse {
  readonly competitionId: string;
  readonly state: TrackingState;
}

export interface ReviewQueueRequest {
  readonly search?: string;
  readonly status?: CompetitionStatus | 'all';
  readonly limit?: number;
  readonly offset?: number;
}

export interface ReviewQueueResponse {
  readonly items: Competition[];
  readonly total: number;
}

export type ReviewAction = 'approve' | 'reject' | 'archive' | 'reopen';

export interface ReviewOverrides {
  readonly title?: string;
  readonly promoter?: string;
  readonly description?: string;
  readonly url?: string;
  readonly endDate?: string | null;
  readonly category?: CompetitionCategory;
  readonly entryFrequency?: Competition['entryFrequency'];
  readonly prizeValue?: number | null;
  readonly prizeDescription?: string | null;
  readonly entryQuestion?: string | null;
  readonly entryAnswer?: string | null;
}

export interface ReviewCompetitionRequest {
  readonly competitionId: string;
  readonly action: ReviewAction;
  readonly overrides?: ReviewOverrides;
}

export interface ReviewCompetitionResponse {
  readonly competition: Competition;
}

export interface CompetitionDetailResponse {
  readonly competition: Competition;
  readonly channels: CompetitionChannel[];
}

export interface DedupEventsResponse {
  readonly items: DedupEvent[];
  readonly total: number;
}

export interface DashboardStats {
  readonly pending: number;
  readonly live: number;
  readonly rejected: number;
  readonly archived: number;
  readonly channels: number;
  readonly mergedChannels: number;
  readonly ingestedLast24h: number;
  readonly lastIngestAt: string | null;
}

export interface ApiErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
  };
}

export interface CompetitionStatusFilter {
  readonly status: CompetitionStatus;
}

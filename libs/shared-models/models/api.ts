import type {
  Competition,
  CompetitionChannel,
  CompetitionCategory,
  CompetitionForum,
  CompetitionStatus,
} from './competition';
import type { TrackingCounts, TrackingState } from './tracking';

export type CompetitionSort = 'ending-soon' | 'newest' | 'prize-value' | 'title';
export type SortDirection = 'asc' | 'desc';
/** The direction each sort uses when the request does not name one. */
export const DEFAULT_SORT_DIRECTION: Record<CompetitionSort, SortDirection> = {
  'ending-soon': 'asc',
  newest: 'desc',
  'prize-value': 'desc',
  title: 'asc',
};

export const COMPETITION_SORTS: readonly { value: CompetitionSort; label: string }[] = [
  { value: 'ending-soon', label: 'Ending soon' },
  { value: 'newest', label: 'Newest first' },
  { value: 'prize-value', label: 'Biggest prize' },
  { value: 'title', label: 'A–Z' },
] as const;

export interface ListCompetitionsRequest {
  readonly search?: string;
  readonly label?: CompetitionCategory | 'all';
  readonly trackingState?: TrackingState | 'all';
  readonly sort?: CompetitionSort;
  readonly sortDirection?: SortDirection;
  readonly includeEnded?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface LabelFacet {
  readonly label: CompetitionCategory;
  readonly count: number;
}

export interface ListCompetitionsResponse {
  readonly items: Competition[];
  readonly total: number;
  readonly counts: TrackingCounts;
  readonly labelFacets: LabelFacet[];
}

export interface SetTrackingRequest {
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
/** What the API accepts: `save` edits a listing and leaves its status unchanged. */
export type ReviewRequestAction = ReviewAction | 'save';

export interface ReviewOverrides {
  readonly title?: string;
  readonly promoter?: string | null;
  readonly description?: string;
  readonly url?: string;
  readonly endDate?: string | null;
  readonly labels?: readonly CompetitionCategory[];
  readonly entryFrequency?: Competition['entryFrequency'];
  readonly prizeValue?: number | null;
  readonly prizeDescription?: string | null;
  readonly entryQuestion?: string | null;
  readonly entryAnswer?: string | null;
}

export interface ReviewCompetitionRequest {
  readonly competitionId: string;
  readonly action: ReviewRequestAction;
  readonly overrides?: ReviewOverrides;
}

export interface ReviewCompetitionResponse {
  readonly competition: Competition;
}

export interface DeleteCompetitionRequest {
  readonly competitionId: string;
}
export interface DeleteCompetitionResponse {
  readonly deleted: true;
  readonly id: string;
  readonly title: string;
}
export interface CompetitionDetailResponse {
  readonly competition: Competition;
  readonly channels: CompetitionChannel[];
  /** Forum threads the listing was captured from. Shown in the backoffice only. */
  readonly forums: CompetitionForum[];
}

export interface DashboardStats {
  readonly pending: number;
  readonly live: number;
  readonly rejected: number;
  readonly archived: number;
  readonly channels: number;
  readonly mergedChannels: number;
  readonly forumSources: number;
  readonly totalComments: number;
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

/** Public Supabase settings served by GET /api/config. */
export interface AuthConfigResponse {
  readonly supabaseUrl: string;
  readonly supabaseAnonKey: string;
}

/** The signed-in user, from GET /api/me. `isAdmin` is decided by the API. */
export interface MeResponse {
  readonly id: string;
  readonly email: string;
  readonly isAdmin: boolean;
}

/** Personal data export from GET /api/me/export. The password hash is never included. */
export interface MyDataExport {
  readonly exportedAt: string;
  readonly profile: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string;
    readonly createdAt: string;
  };
  readonly signIn: {
    readonly emailConfirmedAt: string | null;
    readonly lastSignInAt: string | null;
    readonly methods: readonly {
      readonly provider: string;
      readonly providerId: string;
      readonly createdAt: string | null;
      readonly lastSignInAt: string | null;
    }[];
  };
  readonly tracking: readonly {
    readonly competitionId: string;
    readonly competitionTitle: string;
    readonly state: string;
    readonly updatedAt: string;
  }[];
  readonly comments: readonly {
    readonly id: string;
    readonly competitionId: string;
    readonly competitionTitle: string;
    readonly parentId: string | null;
    readonly content: string;
    readonly isPinned: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
  }[];
}

/** Body of POST /api/me/delete. `confirmEmail` must match the account's email. */
export interface DeleteAccountRequest {
  readonly confirmEmail: string;
}

/** Result of POST /api/me/delete. `deleted` is false when the account no longer exists. */
export interface DeleteAccountResponse {
  readonly deleted: boolean;
  readonly commentsDeleted: number;
  readonly repliesDeleted: number;
  readonly trackingDeleted: number;
}

/** The JSON body the API sends with every error response. */
export interface ApiErrorBody {
  readonly error: { readonly code: string; readonly message: string };
}

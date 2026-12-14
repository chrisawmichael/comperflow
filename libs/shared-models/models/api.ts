import type {
  Competition,
  CompetitionChannel,
  CompetitionCategory,
  CompetitionComment,
  CompetitionForum,
  CompetitionStatus,
  EntryFrequency,
  EntryQuestion,
} from './competition';
import type { CompetitionTypeSlug } from './constants';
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
  /** One prize type slug, kept for older callers. Prefer `labels`. */
  readonly label?: CompetitionCategory | 'all';
  /** Prize type slugs to show: OR-ed, a listing needs at least one of them. */
  readonly labels?: readonly string[];
  /** Prize type slugs to hide: any one of them drops the listing. */
  readonly excludeLabels?: readonly string[];
  /** Entry route slugs (competition types) to show: OR-ed. */
  readonly competitionTypes?: readonly string[];
  /** Entry route slugs to hide: any one of them drops the listing. */
  readonly excludeCompetitionTypes?: readonly string[];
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

/** One entry route (competition type slug) and how many listings use it. */
export interface RouteFacet {
  readonly competitionType: string;
  readonly count: number;
}

/** The list's totals and facets without its rows (`POST /api/competitions/summary`). */
export interface CompetitionsSummaryResponse {
  readonly total: number;
  readonly counts: TrackingCounts;
  /** Sum of the stated prize values of the caller's Entered listings (same scope as counts); 0 signed out. */
  readonly enteredValue: number;
  readonly labelFacets: LabelFacet[];
  readonly routeFacets: RouteFacet[];
}
/** The list's filters, with no sort and no paging: they do not change a total or a facet. */
export type CompetitionsSummaryRequest = Omit<
  ListCompetitionsRequest,
  'sort' | 'sortDirection' | 'limit' | 'offset'
>;
export interface ListCompetitionsResponse extends CompetitionsSummaryResponse {
  readonly items: Competition[];
}

export interface SetTrackingRequest {
  readonly competitionId: string;
  readonly state: TrackingState;
}

/** The listing as the server stored it, in the shape of a directory list item. */
export type SetTrackingResponse = Competition;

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
  readonly termsUrl?: string | null;
  /** Null or empty clears the type. */
  readonly competitionType?: CompetitionTypeSlug | null;
  readonly startDate?: string | null;
  readonly drawDate?: string | null;
  readonly winnersCount?: number | null;
  readonly minAge?: number | null;
  readonly eligibility?: string | null;
  readonly purchaseRequired?: boolean | null;
  readonly accountRequired?: boolean | null;
  readonly entryRequirements?: readonly string[];
  readonly labels?: readonly CompetitionCategory[];
  /** Null clears the frequency. */
  readonly entryFrequency?: Competition['entryFrequency'];
  readonly prizeValue?: number | null;
  readonly prizeDescription?: string | null;
  /** Null clears the suggested label. */
  readonly suggestedLabel?: string | null;
  readonly entryQuestions?: readonly EntryQuestion[];
}

/**
 * Fields the terms and conditions state, each null when they say nothing about it.
 * Returned for every field, including ones the listing already has; the client
 * decides which differ.
 */
export interface TermsFindings {
  readonly endDate: string | null;
  readonly drawDate: string | null;
  readonly startDate: string | null;
  readonly winnersCount: number | null;
  readonly minAge: number | null;
  readonly eligibility: string | null;
  readonly purchaseRequired: boolean | null;
  readonly accountRequired: boolean | null;
  /** Empty when the terms list none. */
  readonly entryRequirements: readonly string[];
  readonly entryFrequency: EntryFrequency | null;
  readonly prizeValue: number | null;
  readonly promoter: string | null;
}
/** Read terms for a listing. Either `text` (pasted) or a URL is used; the URL is `termsUrl`, else the stored one. */
export interface TermsReadRequest {
  readonly competitionId: string;
  readonly termsUrl?: string;
  readonly text?: string;
}
export interface TermsReadResponse {
  readonly source: 'url' | 'text';
  readonly findings: TermsFindings;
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
  /** The comment thread, pinned first then oldest first. */
  readonly comments: CompetitionComment[];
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

/** One suggested label name and how many listings carry it. */
export interface LabelSuggestionCount {
  readonly name: string;
  readonly count: number;
}
export interface LabelSuggestionsResponse {
  readonly items: LabelSuggestionCount[];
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
  readonly reports: readonly {
    readonly id: string;
    readonly competitionId: string;
    readonly competitionTitle: string;
    readonly reason: string;
    readonly note: string | null;
    readonly status: string;
    readonly createdAt: string;
    readonly resolvedAt: string | null;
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

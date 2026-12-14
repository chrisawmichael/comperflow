import type { CompetitionTypeSlug } from './constants';
import type { TrackingState } from './tracking';

/**
 * Competition domain model — the single source of truth shared by the public
 * directory, the backoffice review panel and the local ingestion workers.
 *
 * Status is intentionally lower-case in TypeScript so it maps 1:1 onto the
 * PostgreSQL `competition_status` enum without a translation layer.
 */
export type CompetitionStatus = 'pending' | 'live' | 'rejected' | 'archived';

export const COMPETITION_STATUSES = ['pending', 'live', 'rejected', 'archived'] as const;

export type CompetitionCategory =
  | 'cash'
  | 'cars'
  | 'holidays'
  | 'uk-holidays'
  | 'foreign-holidays'
  | 'tech'
  | 'gaming'
  | 'food-drink'
  | 'vouchers'
  | 'tickets'
  | 'home-garden'
  | 'family'
  | 'books'
  | 'health-beauty'
  | 'fashion'
  | 'pets'
  | 'sports-outdoors'
  | 'hobbies-crafts'
  | 'other';

export interface CategoryOption {
  readonly value: CompetitionCategory;
  readonly label: string;
}

const LABEL_OPTIONS: readonly CategoryOption[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'cars', label: 'Cars & Transport' },
  { value: 'holidays', label: 'Holidays' },
  { value: 'uk-holidays', label: 'UK Holidays' },
  { value: 'foreign-holidays', label: 'Foreign Holidays' },
  { value: 'tech', label: 'Tech' },
  { value: 'gaming', label: 'Gaming' },
  { value: 'food-drink', label: 'Food & Drink' },
  { value: 'vouchers', label: 'Vouchers' },
  { value: 'tickets', label: 'Tickets' },
  { value: 'home-garden', label: 'Home & Garden' },
  { value: 'family', label: 'Family' },
  { value: 'books', label: 'Books & Entertainment' },
  { value: 'health-beauty', label: 'Health & Beauty' },
  { value: 'fashion', label: 'Fashion & Jewellery' },
  { value: 'pets', label: 'Pets' },
  { value: 'sports-outdoors', label: 'Sports & Outdoors' },
  { value: 'hobbies-crafts', label: 'Hobbies & Crafts' },
  { value: 'other', label: 'Other' },
] as const;
/**
 * Every prize label, in the order users see them (editor checkboxes, public filter chips):
 * alphabetical by name, with Other always last. Sorted here so a new label needs no placing.
 */
export const COMPETITION_LABELS: readonly CategoryOption[] = [...LABEL_OPTIONS].sort((a, b) =>
  a.value === 'other' ? 1 : b.value === 'other' ? -1 : a.label.localeCompare(b.label, 'en-GB'),
);

export type EntryFrequency = 'one-off' | 'daily' | 'weekly' | 'monthly' | 'instant';
/** Entry frequencies with display names, in the order the backoffice editor lists them. */
export const ENTRY_FREQUENCY_OPTIONS = {
  'one-off': 'One-off',
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  instant: 'Instant win',
} as const satisfies Record<EntryFrequency, string>;
/** Competition type display names. Match `competition_types.name` (seed.sql and migration 20250101000300). */
export const COMPETITION_TYPE_OPTIONS = {
  'simple-form': 'Simple Web Form',
  gleam: 'Gleam',
  rafflecopter: 'Rafflecopter',
  facebook: 'Facebook',
  instagram: 'Instagram',
  twitter: 'Twitter / X',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  email: 'Email Entry',
  'text-to-win': 'Text to Win',
  'instant-win': 'Instant Win',
  creative: 'Creative Contest',
  postal: 'Postal Entry',
  app: 'App Only',
  other: 'Other',
} as const satisfies Record<CompetitionTypeSlug, string>;
/** A quiz question, or a tie-breaker (a deciding sentence asked on the same form). */
export type EntryQuestionKind = 'question' | 'tiebreaker';
/**
 * One entry question and its answer. At least one of the two is set: a forum
 * post can give an answer without the question, a page a question without one.
 */
export interface EntryQuestion {
  readonly question: string | null;
  readonly answer: string | null;
  readonly kind: EntryQuestionKind;
}

export interface CompetitionLabel {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly icon?: string | null;
  readonly displayOrder: number;
}

export interface CompetitionType {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description?: string | null;
}

export interface Forum {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly baseUrl?: string | null;
}

export interface CompetitionForum {
  readonly id: string;
  readonly forumId: string;
  readonly forumSlug: string;
  readonly forumName: string;
  readonly threadUrl: string;
  readonly threadTitle?: string | null;
  readonly discoveredAt: string;
}

export interface CompetitionComment {
  readonly id: string;
  readonly competitionId: string;
  readonly userId: string;
  readonly userName?: string;
  readonly parentId?: string | null;
  readonly content: string;
  readonly isPinned?: boolean;
  readonly createdAt: string;
  readonly updatedAt?: string;
}

export interface CompetitionChannel {
  readonly id: string;
  readonly url: string;
  readonly canonicalUrl: string;
  readonly source: string;
  readonly discoveredAt: string;
  /** Why the URL was merged into the listing: 2 same promoter, closing date and a similar title, 3 similar title. Null for the original. */
  readonly mergeTier: 2 | 3 | null;
  /** Title similarity (0 to 1) for a tier 3 merge, otherwise null. */
  readonly mergeSimilarity: number | null;
}
/** Another live listing for the same prize, entered a different way (same promoter and end date). */
export interface CompetitionSibling {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly competitionType: string | null;
  readonly competitionTypeName: string | null;
}
export interface Competition {
  readonly id: string;
  readonly title: string;
  readonly promoter?: string | null;
  readonly description: string;
  /** The canonical public entry URL (tracking parameters stripped). */
  readonly url: string;
  readonly canonicalUrl: string;
  /** ISO-8601 calendar date (`YYYY-MM-DD`). Null when the closing date is unknown. */
  readonly endDate: string | null;
  /** One or more labels, ordered by catalogue display order. */
  readonly labels: readonly CompetitionLabel[];
  readonly competitionTypeId?: string | null;
  readonly competitionType?: string | null;
  readonly competitionTypeName?: string | null;
  readonly startDate?: string | null;
  /** ISO date the winner is drawn or announced, when known. */
  readonly drawDate?: string | null;
  readonly winnersCount?: number | null;
  readonly minAge?: number | null;
  readonly eligibility?: string | null;
  readonly purchaseRequired?: boolean | null;
  readonly accountRequired?: boolean | null;
  readonly entryRequirements?: readonly string[];
  readonly termsUrl?: string | null;
  readonly entryFrequency: EntryFrequency | null;
  readonly prizeValue: number | null;
  readonly prizeDescription: string | null;
  /** Category name the capture model proposed when no label fitted; set only on an `other` listing. */
  readonly suggestedLabel?: string | null;
  /** In page order. The first `question` entry is what the public directory shows. */
  readonly entryQuestions: readonly EntryQuestion[];
  readonly status: CompetitionStatus;
  readonly trackingState: TrackingState;
  readonly channelCount: number;
  /** Only on public directory items (`api_list_competitions`, `api_set_tracking`). */
  readonly siblings?: readonly CompetitionSibling[];
  readonly channels?: readonly CompetitionChannel[];
  readonly forumCount?: number;
  readonly forums?: readonly CompetitionForum[];
  readonly commentsCount?: number;
  readonly comments?: readonly CompetitionComment[];
  readonly firstSeenAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string | null;
}

/** A competition with no user-specific tracking data — used by the backoffice. */
export type CompetitionRecord = Omit<Competition, 'trackingState' | 'channels'>;

export function isCompetitionCategory(value: string): value is CompetitionCategory {
  return COMPETITION_LABELS.some((option) => option.value === value);
}

export function categoryLabel(category: string): string {
  return COMPETITION_LABELS.find((option) => option.value === category)?.label ?? 'Other';
}

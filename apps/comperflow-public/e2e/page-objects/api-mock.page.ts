import { BasePage, type InterceptedRequest, type MockResponse } from '@mechris3/glassbox';

const json = (body: unknown, status = 200): MockResponse => ({ status, body: JSON.stringify(body) });

interface MockLabel {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly icon: string;
  readonly displayOrder: number;
}

interface MockListing {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly canonicalUrl: string;
  readonly endDate: string | null;
  readonly labels: readonly MockLabel[];
  readonly competitionType: string | null;
  readonly entryFrequency: string;
  readonly prizeValue: number | null;
  readonly prizeDescription: string;
  readonly entryQuestions: readonly unknown[];
  readonly status: string;
  readonly trackingState: 'neutral' | 'entered' | 'ignored';
  readonly channelCount: number;
  readonly firstSeenAt: string;
  readonly updatedAt: string;
  readonly publishedAt: string;
}

/** The live catalogue the mocked list endpoint filters; journeys never hit a real database. */
const LISTINGS: readonly MockListing[] = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    title: 'E2E Coffee Hamper',
    description: 'A mocked competition.',
    url: 'https://example.com/e2e',
    canonicalUrl: 'https://example.com/e2e',
    endDate: '2030-01-15',
    labels: [],
    competitionType: 'simple-form',
    entryFrequency: 'one-off',
    prizeValue: 100,
    prizeDescription: 'Coffee',
    entryQuestions: [],
    status: 'live',
    trackingState: 'neutral',
    channelCount: 1,
    firstSeenAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    publishedAt: '2026-01-01T00:00:00.000Z',
  },
];

const SORTS = ['ending-soon', 'newest', 'prize-value', 'title'] as const;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/** Every filter the app can post, with the SQL function's defaults. */
interface ListFilters {
  readonly search: string;
  readonly labels: readonly string[];
  readonly excludeLabels: readonly string[];
  readonly competitionTypes: readonly string[];
  readonly excludeCompetitionTypes: readonly string[];
  readonly trackingState: string;
  readonly sort: string;
  readonly sortDirection: 'asc' | 'desc';
  readonly includeEnded: boolean;
  readonly limit: number;
  readonly offset: number;
}

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const asSlugs = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
    : [];

/**
 * Reads the posted body. Unknown and missing fields fall back to the SQL
 * function's defaults, and a body-less request lists everything.
 */
const parseFilters = (body: string): ListFilters => {
  let payload: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    // No body: the mocked endpoint answers like a request with no filters.
  }

  const askedSort = asText(payload['sort']);
  const sort = (SORTS as readonly string[]).includes(askedSort) ? askedSort : 'ending-soon';
  const askedDirection = asText(payload['sortDirection']).toLowerCase();
  const sortDirection: 'asc' | 'desc' =
    askedDirection === 'asc' || askedDirection === 'desc'
      ? askedDirection
      : sort === 'newest' || sort === 'prize-value'
        ? 'desc'
        : 'asc';
  // `label` and `competitionType` are the one-value forms older callers still send.
  const legacyLabel = asText(payload['label']);
  const legacyType = asText(payload['competitionType']);
  const limit = Number(payload['limit']);
  const offset = Number(payload['offset']);

  return {
    search: asText(payload['search']),
    labels: [...asSlugs(payload['labels']), ...(legacyLabel !== '' && legacyLabel !== 'all' ? [legacyLabel] : [])],
    excludeLabels: asSlugs(payload['excludeLabels']),
    competitionTypes: [...asSlugs(payload['competitionTypes']), ...(legacyType !== '' && legacyType !== 'all' ? [legacyType] : [])],
    excludeCompetitionTypes: asSlugs(payload['excludeCompetitionTypes']),
    trackingState: asText(payload['trackingState']) || 'all',
    sort,
    sortDirection,
    includeEnded: payload['includeEnded'] === true,
    limit: Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT) : DEFAULT_LIMIT,
    offset: Number.isFinite(offset) ? Math.max(Math.trunc(offset), 0) : 0,
  };
};

const today = (): string => new Date().toISOString().slice(0, 10);

const matchesSearch = (listing: MockListing, search: string): boolean => {
  if (search === '') return true;
  const needle = search.toLowerCase();
  return listing.title.toLowerCase().includes(needle) || listing.description.toLowerCase().includes(needle);
};

/** Included chips are OR-ed, an exclusion always wins, and a null route survives exclusions. */
const matchesChips = (listing: MockListing, filters: ListFilters): boolean => {
  const labels = listing.labels.map((label) => label.slug);
  if (filters.labels.length > 0 && !filters.labels.some((slug) => labels.includes(slug))) return false;
  if (filters.excludeLabels.some((slug) => labels.includes(slug))) return false;
  const route = listing.competitionType;
  if (filters.competitionTypes.length > 0 && (route === null || !filters.competitionTypes.includes(route))) return false;
  if (route !== null && filters.excludeCompetitionTypes.includes(route)) return false;
  return true;
};

const sortValue = (listing: MockListing, sort: string): string | number | null =>
  sort === 'ending-soon'
    ? listing.endDate
    : sort === 'newest'
      ? listing.firstSeenAt
      : sort === 'prize-value'
        ? listing.prizeValue
        : listing.title.toLowerCase();

const compareValues = (a: string | number, b: string | number): number =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));

/** The SQL order by: the chosen column, a title tiebreak, and empty values last either way. */
const compareBy = (filters: ListFilters) => (a: MockListing, b: MockListing): number => {
  const left = sortValue(a, filters.sort);
  const right = sortValue(b, filters.sort);
  if (left !== right) {
    if (left === null || left === undefined) return 1;
    if (right === null || right === undefined) return -1;
    return compareValues(left, right) * (filters.sortDirection === 'asc' ? 1 : -1);
  }
  return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
};

/** The list payload, filtered and counted exactly like `api_list_competitions`. */
const listCompetitions = (body: string) => {
  const filters = parseFilters(body);
  // `base` applies search and includeEnded only; the facets are counted from it.
  const base = LISTINGS.filter(
    (listing) =>
      listing.status === 'live' &&
      matchesSearch(listing, filters.search) &&
      (filters.includeEnded || listing.endDate === null || listing.endDate >= today()),
  );
  // `joined` adds the chips; the counts ignore only the tracking tab.
  const joined = base.filter((listing) => matchesChips(listing, filters));
  const filtered = joined.filter(
    (listing) => filters.trackingState === 'all' || listing.trackingState === filters.trackingState,
  );
  const tally = (slugs: readonly string[]): [string, number][] => {
    const counts = new Map<string, number>();
    for (const slug of slugs) counts.set(slug, (counts.get(slug) ?? 0) + 1);
    return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  };
  const countOf = (state: MockListing['trackingState']): number =>
    joined.filter((listing) => listing.trackingState === state).length;

  return {
    items: [...filtered]
      .sort(compareBy(filters))
      .slice(filters.offset, filters.offset + filters.limit),
    total: filtered.length,
    counts: {
      all: joined.length,
      neutral: countOf('neutral'),
      entered: countOf('entered'),
      ignored: countOf('ignored'),
    },
    enteredValue: joined
      .filter((listing) => listing.trackingState === 'entered')
      .reduce((sum, listing) => sum + (listing.prizeValue ?? 0), 0),
    labelFacets: tally(base.flatMap((listing) => listing.labels.map((label) => label.slug))).map(([label, count]) => ({
      label,
      count,
    })),
    routeFacets: tally(
      base.flatMap((listing) => (listing.competitionType === null ? [] : [listing.competitionType])),
    ).map(([competitionType, count]) => ({ competitionType, count })),
  };
};

/** Mocks the workers API and GoTrue so journeys need no live Supabase. */
export class ApiMockPage extends BasePage {
  async enableAnonymousMocks() {
    await this.interceptRequests(
      ['*/api/*', 'http://127.0.0.1:54321/auth/v1/*'],
      async (request: InterceptedRequest): Promise<MockResponse | null> => {
        const url = request.url;
        // Cross-origin calls to GoTrue send custom headers, so the browser preflights them.
        if (request.method === 'OPTIONS') {
          return {
            status: 204,
            headers: { 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' },
            body: '',
          };
        }
        if (url.includes('/api/config')) {
          return json({ supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'e2e-anon-key' });
        }
        if (url.includes('/api/competitions/list')) {
          return json(listCompetitions(request.body));
        }
        if (url.includes('/api/me')) {
          return json({ error: { code: 'unauthorized', message: 'Sign in required' } }, 401);
        }
        if (url.includes('/auth/v1/signup')) {
          return json({
            id: '00000000-0000-4000-8000-0000000000aa',
            aud: 'authenticated',
            role: '',
            email: 'new.user@example.com',
            identities: [{ identity_id: 'e2e', provider: 'email' }],
            app_metadata: {},
            user_metadata: {},
            created_at: '2026-01-01T00:00:00.000Z',
          });
        }
        if (url.includes('/auth/v1/')) {
          return json({ message: 'not mocked' }, 400);
        }
        return json({ error: { code: 'not_found', message: 'not mocked' } }, 404);
      },
    );
  }
}

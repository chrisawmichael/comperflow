import { of, throwError } from 'rxjs';
import type {
  Competition,
  CompetitionDetailResponse,
  DashboardStats,
  DedupEventsResponse,
  ReviewCompetitionRequest,
  ReviewCompetitionResponse,
  ReviewQueueRequest,
  ReviewQueueResponse,
} from '@comp-pulse/shared-models';

export function makeCompetition(overrides: Partial<Competition> = {}): Competition {
  return {
    id: 'pending-1',
    title: 'Win a £1,000 John Lewis Gift Card',
    promoter: 'Highstreet Rewards',
    description: 'A four-figure gift card for the home department.',
    url: 'https://example.com/john-lewis',
    canonicalUrl: 'https://example.com/john-lewis',
    endDate: '2030-05-18',
    category: 'vouchers',
    entryFrequency: 'one-off',
    prizeValue: 1000,
    prizeDescription: '£1,000 John Lewis gift card',
    entryQuestion: null,
    entryAnswer: null,
    status: 'pending',
    trackingState: 'neutral',
    channelCount: 1,
    firstSeenAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-01T09:00:00.000Z',
    publishedAt: null,
    ...overrides,
  };
}

const FIRST = makeCompetition();
const SECOND = makeCompetition({
  id: 'pending-2',
  title: 'Dyson Airwrap Styling Set',
  promoter: 'Prize Partners Ltd',
  description: 'The complete Airwrap set.',
  url: 'https://example.com/dyson',
  canonicalUrl: 'https://example.com/dyson',
  endDate: null,
  category: 'tech',
  prizeValue: 479,
  channelCount: 2,
});

export class FakeBackofficeApi {
  failReview = false;
  readonly reviewCalls: ReviewCompetitionRequest[] = [];
  readonly requestedStatuses: string[] = [];
  readonly detailCalls: string[] = [];

  queueResponse: ReviewQueueResponse = { items: [FIRST, SECOND], total: 2 };

  statsResponse: DashboardStats = {
    pending: 2,
    live: 10,
    rejected: 1,
    archived: 1,
    channels: 19,
    mergedChannels: 2,
    ingestedLast24h: 3,
    lastIngestAt: '2026-11-02T10:00:00.000Z',
  };

  eventsResponse: DedupEventsResponse = {
    items: [
      {
        id: 2,
        sourceId: 'feed-2',
        incomingUrl: 'https://example.com/dyson?fbclid=1',
        canonicalUrl: 'https://example.com/dyson',
        tier: 3,
        decision: 'merged',
        competitionId: 'pending-2',
        similarity: 0.93,
        createdAt: '2026-11-02T09:30:00.000Z',
      },
      {
        id: 1,
        sourceId: 'feed-1',
        incomingUrl: 'https://example.com/john-lewis',
        canonicalUrl: 'https://example.com/john-lewis',
        tier: null,
        decision: 'inserted',
        competitionId: 'pending-1',
        similarity: null,
        createdAt: '2026-11-02T09:00:00.000Z',
      },
    ],
    total: 2,
  };

  reviewQueue(request: ReviewQueueRequest = {}) {
    this.requestedStatuses.push(request.status ?? 'pending');
    return of(this.queueResponse);
  }

  review(request: ReviewCompetitionRequest) {
    this.reviewCalls.push(request);
    if (this.failReview) {
      return throwError(() => ({ error: { error: { code: 'invalid_request', message: 'An end date is required before publishing' } } }));
    }

    const base = this.queueResponse.items.find((item) => item.id === request.competitionId) ?? FIRST;
    const overrides = request.overrides ?? {};
    const status: Competition['status'] =
      request.action === 'approve'
        ? 'live'
        : request.action === 'reject'
          ? 'rejected'
          : request.action === 'archive'
            ? 'archived'
            : 'pending';

    const competition: Competition = {
      ...base,
      title: overrides.title ?? base.title,
      promoter: overrides.promoter ?? base.promoter,
      description: overrides.description ?? base.description,
      url: overrides.url ?? base.url,
      endDate: overrides.endDate === undefined ? base.endDate : overrides.endDate,
      category: overrides.category ?? base.category,
      entryFrequency: overrides.entryFrequency ?? base.entryFrequency,
      prizeValue: overrides.prizeValue === undefined ? base.prizeValue : overrides.prizeValue,
      prizeDescription: overrides.prizeDescription === undefined ? base.prizeDescription : overrides.prizeDescription,
      entryQuestion: overrides.entryQuestion === undefined ? base.entryQuestion : overrides.entryQuestion,
      entryAnswer: overrides.entryAnswer === undefined ? base.entryAnswer : overrides.entryAnswer,
      status,
    };

    this.queueResponse = {
      items: this.queueResponse.items.filter((item) => item.id !== request.competitionId),
      total: Math.max(0, this.queueResponse.total - 1),
    };
    if (request.action === 'approve' || request.action === 'reject') {
      this.statsResponse = { ...this.statsResponse, pending: Math.max(0, this.statsResponse.pending - 1) };
    }

    return of<ReviewCompetitionResponse>({ competition });
  }

  stats() {
    return of(this.statsResponse);
  }

  dedupEvents(_limit = 20) {
    return of(this.eventsResponse);
  }

  competitionDetail(competitionId: string) {
    this.detailCalls.push(competitionId);
    const competition =
      this.queueResponse.items.find((item) => item.id === competitionId) ?? makeCompetition({ id: competitionId });
    return of<CompetitionDetailResponse>({
      competition,
      channels: [
        {
          id: `${competitionId}-channel`,
          url: competition.url,
          canonicalUrl: competition.canonicalUrl,
          source: 'feed',
          discoveredAt: '2026-11-01T09:00:00.000Z',
        },
      ],
    });
  }
}

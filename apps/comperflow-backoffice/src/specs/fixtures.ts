import { of, throwError } from 'rxjs';
import type {
  CaptureCounts,
  CapturePageResponse,
  CaptureReport,
  Competition,
  CompetitionCapturePage,
  CompetitionChannel,
  CompetitionDetailResponse,
  CompetitionLabel,
  DashboardStats,
  DeleteCompetitionRequest,
  DeleteCompetitionResponse,
  LabelSuggestionsResponse,
  ReviewCapturesRequest,
  ReviewCapturesResponse,
  ReviewCompetitionRequest,
  ReviewCompetitionResponse,
  ReviewQueueRequest,
  ReviewQueueResponse,
  TermsFindings,
  TermsReadRequest,
  TermsReadResponse,
} from '@comperflow/shared-models';

export function makeLabel(slug: string, name: string, displayOrder = 1): CompetitionLabel {
  return { id: `lbl-${slug}`, slug, name, displayOrder };
}

export function makeCompetition(overrides: Partial<Competition> = {}): Competition {
  return {
    id: 'pending-1',
    title: 'Win a £1,000 John Lewis Gift Card',
    description: 'A four-figure gift card for the home department.',
    url: 'https://example.com/john-lewis',
    canonicalUrl: 'https://example.com/john-lewis',
    endDate: '2030-05-18',
    labels: [makeLabel('vouchers', 'Vouchers & Gift Cards', 7)],
    entryFrequency: 'one-off',
    prizeValue: 1000,
    prizeDescription: '£1,000 John Lewis gift card',
    entryQuestions: [],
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
  description: 'The complete Airwrap set.',
  url: 'https://example.com/dyson',
  canonicalUrl: 'https://example.com/dyson',
  endDate: null,
  labels: [makeLabel('tech', 'Tech & Gadgets', 4)],
  prizeValue: 479,
  channelCount: 2,
});

export const NO_FINDINGS: TermsFindings = {
  endDate: null,
  drawDate: null,
  startDate: null,
  winnersCount: null,
  minAge: null,
  eligibility: null,
  purchaseRequired: null,
  accountRequired: null,
  entryRequirements: [],
  entryFrequency: null,
  prizeValue: null,
  promoter: null,
};
export function makeCapture(overrides: Partial<CaptureReport> = {}): CaptureReport {
  return {
    id: 'cap-1',
    pageUrl: 'https://forum.example.com/thread/1',
    pageTitle: 'Comps thread',
    entryUrl: 'https://example.com/win-a-car',
    pageType: 'forum',
    pageReason: 'A forum thread listing competitions.',
    pageSignals: ['Posts: 23,446', 'Quote and Report links'],
    capturedAt: '2026-11-01T09:00:00.000Z',
    status: 'failed',
    attempts: 3,
    error: 'The model returned no listings',
    competitions: [{ competitionId: null, title: 'Win a car', url: 'https://example.com/win-a-car', decision: 'failed' }],
    warnings: [],
    updatedAt: '2026-11-01T09:05:00.000Z',
    createdAt: '2026-11-01T09:00:00.000Z',
    hasPageText: true,
    ...overrides,
  };
}

export class FakeBackofficeApi {
  captureItems: CaptureReport[] = [makeCapture()];
  captureCounts: CaptureCounts = { pending: 1, processing: 0, done: 4, failed: 1 };
  captureError: string | null = null;
  capturePageText: string | null = 'Page text of the capture';
  readonly captureRequests: ReviewCapturesRequest[] = [];
  readonly capturePageCalls: string[] = [];
  readonly retryCalls: string[] = [];
  readonly clearCalls: string[] = [];
  failReview = false;
  /** An API error message to fail read-terms with, or null. */
  termsError: string | null = null;
  termsResponse: TermsReadResponse = { source: 'url', findings: NO_FINDINGS };
  readonly termsCalls: TermsReadRequest[] = [];
  failDelete = false;
  failSuggestions = false;
  suggestionsResponse: LabelSuggestionsResponse = { items: [] };
  readonly reviewCalls: ReviewCompetitionRequest[] = [];
  readonly deleteCalls: string[] = [];
  readonly requestedStatuses: string[] = [];
  readonly detailCalls: string[] = [];
  forums: CompetitionDetailResponse['forums'] = [];
  capturePages: CompetitionCapturePage[] = [];
  readonly competitionCapturesCalls: string[] = [];
  /** Channels returned for every listing; the original entry URL when unset. */
  channels: CompetitionChannel[] | null = null;

  queueResponse: ReviewQueueResponse = { items: [FIRST, SECOND], total: 2 };

  statsResponse: DashboardStats = {
    pending: 2,
    live: 10,
    rejected: 1,
    archived: 1,
    channels: 19,
    mergedChannels: 2,
    forumSources: 4,
    totalComments: 2,
  };

  reviewQueue(request: ReviewQueueRequest = {}) {
    this.requestedStatuses.push(request.status ?? 'pending');
    return of(this.queueResponse);
  }

  review(request: ReviewCompetitionRequest) {
    this.reviewCalls.push(request);
    if (this.failReview) {
      return throwError(() => ({ error: { error: { code: 'invalid_request', message: 'The review failed' } } }));
    }

    const base = this.queueResponse.items.find((item) => item.id === request.competitionId) ?? FIRST;
    const overrides = request.overrides ?? {};
    const status: Competition['status'] =
      request.action === 'save'
        ? base.status
        : request.action === 'approve'
        ? 'live'
        : request.action === 'reject'
          ? 'rejected'
          : request.action === 'archive'
            ? 'archived'
            : 'pending';

    const competition: Competition = {
      ...base,
      title: overrides.title ?? base.title,
      promoter: overrides.promoter === undefined ? base.promoter : overrides.promoter,
      description: overrides.description ?? base.description,
      url: overrides.url ?? base.url,
      termsUrl: overrides.termsUrl === undefined ? base.termsUrl : overrides.termsUrl,
      competitionType: overrides.competitionType === undefined ? base.competitionType : overrides.competitionType,
      startDate: overrides.startDate === undefined ? base.startDate : overrides.startDate,
      endDate: overrides.endDate === undefined ? base.endDate : overrides.endDate,
      drawDate: overrides.drawDate === undefined ? base.drawDate : overrides.drawDate,
      winnersCount: overrides.winnersCount === undefined ? base.winnersCount : overrides.winnersCount,
      minAge: overrides.minAge === undefined ? base.minAge : overrides.minAge,
      eligibility: overrides.eligibility === undefined ? base.eligibility : overrides.eligibility,
      purchaseRequired: overrides.purchaseRequired === undefined ? base.purchaseRequired : overrides.purchaseRequired,
      accountRequired: overrides.accountRequired === undefined ? base.accountRequired : overrides.accountRequired,
      entryRequirements: overrides.entryRequirements ?? base.entryRequirements,
      labels: overrides.labels
        ? overrides.labels.map((slug) => makeLabel(slug, slug))
        : base.labels,
      entryFrequency: overrides.entryFrequency === undefined ? base.entryFrequency : overrides.entryFrequency,
      prizeValue: overrides.prizeValue === undefined ? base.prizeValue : overrides.prizeValue,
      prizeDescription: overrides.prizeDescription === undefined ? base.prizeDescription : overrides.prizeDescription,
      suggestedLabel: overrides.suggestedLabel === undefined ? base.suggestedLabel : overrides.suggestedLabel,
      entryQuestions: overrides.entryQuestions ?? base.entryQuestions,
      status,
    };

    this.queueResponse =
      request.action === 'save'
        ? {
            ...this.queueResponse,
            items: this.queueResponse.items.map((item) => (item.id === competition.id ? competition : item)),
          }
        : {
            items: this.queueResponse.items.filter((item) => item.id !== request.competitionId),
            total: Math.max(0, this.queueResponse.total - 1),
          };
    if (request.action === 'approve' || request.action === 'reject') {
      this.statsResponse = { ...this.statsResponse, pending: Math.max(0, this.statsResponse.pending - 1) };
    }

    return of<ReviewCompetitionResponse>({ competition });
  }

  deleteCompetition(request: DeleteCompetitionRequest) {
    this.deleteCalls.push(request.competitionId);
    if (this.failDelete) {
      return throwError(() => ({ error: { error: { code: 'not_found', message: 'Delete failed' } } }));
    }
    const target = this.queueResponse.items.find((item) => item.id === request.competitionId);
    if (target) {
      this.queueResponse = {
        items: this.queueResponse.items.filter((item) => item.id !== target.id),
        total: Math.max(0, this.queueResponse.total - 1),
      };
      this.statsResponse = {
        ...this.statsResponse,
        [target.status]: Math.max(0, this.statsResponse[target.status] - 1),
      };
    }
    return of<DeleteCompetitionResponse>({ deleted: true, id: request.competitionId, title: target?.title ?? '' });
  }

  readTerms(request: TermsReadRequest) {
    this.termsCalls.push(request);
    if (this.termsError) {
      return throwError(() => ({ error: { error: { code: 'terms_unsupported', message: this.termsError } } }));
    }
    return of(this.termsResponse);
  }
  captures(request: ReviewCapturesRequest = {}) {
    this.captureRequests.push(request);
    if (this.captureError) {
      return throwError(() => ({ error: { error: { code: 'internal_error', message: this.captureError } } }));
    }
    const status = request.status ?? 'failed';
    const items = this.captureItems.filter((item) => status === 'all' || item.status === status);
    return of<ReviewCapturesResponse>({ items, total: items.length, counts: this.captureCounts });
  }

  capturePage(id: string) {
    this.capturePageCalls.push(id);
    const item = this.captureItems.find((capture) => capture.id === id);
    return of<CapturePageResponse>({
      id,
      pageUrl: item?.pageUrl ?? '',
      pageTitle: item?.pageTitle ?? '',
      pageText: this.capturePageText,
    });
  }

  retryCapture(captureId: string) {
    this.retryCalls.push(captureId);
    this.captureItems = this.captureItems.map((item) =>
      item.id === captureId ? { ...item, status: 'pending', attempts: 0, error: null } : item,
    );
    this.captureCounts = { ...this.captureCounts, failed: this.captureCounts.failed - 1, pending: this.captureCounts.pending + 1 };
    return of({ captureId, status: 'pending' as const });
  }

  clearCapture(captureId: string) {
    this.clearCalls.push(captureId);
    this.captureItems = this.captureItems.filter((item) => item.id !== captureId);
    this.captureCounts = { ...this.captureCounts, failed: this.captureCounts.failed - 1 };
    return of({ captureId });
  }

  labelSuggestions() {
    return this.failSuggestions ? throwError(() => new Error('suggestions failed')) : of(this.suggestionsResponse);
  }
  stats() {
    return of(this.statsResponse);
  }

  competitionCaptures(competitionId: string) {
    this.competitionCapturesCalls.push(competitionId);
    return of({ items: this.capturePages });
  }

  competitionDetail(competitionId: string) {
    this.detailCalls.push(competitionId);
    const competition =
      this.queueResponse.items.find((item) => item.id === competitionId) ?? makeCompetition({ id: competitionId });
    return of<CompetitionDetailResponse>({
      competition,
      comments: [],
      forums: this.forums,
      channels: this.channels ?? [
        {
          id: `${competitionId}-channel`,
          url: competition.url,
          canonicalUrl: competition.canonicalUrl,
          source: 'feed',
          discoveredAt: '2026-11-01T09:00:00.000Z',
          mergeTier: null,
          mergeSimilarity: null,
        },
      ],
    });
  }
}

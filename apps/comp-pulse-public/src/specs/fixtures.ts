import { of, throwError } from 'rxjs';
import type {
  Competition,
  CompetitionLabel,
  ListCompetitionsRequest,
  ListCompetitionsResponse,
  SetTrackingRequest,
  SetTrackingResponse,
} from '@comp-pulse/shared-models';

let sequence = 0;

export function makeLabel(slug: string, name: string, displayOrder = 1): CompetitionLabel {
  return { id: `lbl-${slug}`, slug, name, displayOrder };
}

export function makeCompetition(overrides: Partial<Competition> = {}): Competition {
  sequence += 1;
  return {
    id: `00000000-0000-4000-8000-${sequence.toString().padStart(12, '0')}`,
    title: `Competition ${sequence}`,
    description: 'A test competition.',
    url: `https://example.com/competition-${sequence}`,
    canonicalUrl: `https://example.com/competition-${sequence}`,
    endDate: '2030-01-15',
    labels: [makeLabel('vouchers', 'Vouchers', 7)],
    entryFrequency: 'one-off',
    prizeValue: 100,
    prizeDescription: 'A test prize',
    entryQuestion: null,
    entryAnswer: null,
    status: 'live',
    trackingState: 'neutral',
    channelCount: 1,
    firstSeenAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    publishedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export const FIXED_IDS = {
  coffee: '20000000-0000-4000-8000-000000000008',
  switch: '20000000-0000-4000-8000-000000000004',
  tv: '20000000-0000-4000-8000-000000000006',
} as const;

/** In-memory implementation of the API service used by store and component specs. */
export class FakeCompetitionApi {
  failTracking = false;
  readonly listCalls: ListCompetitionsRequest[] = [];
  readonly trackingCalls: SetTrackingRequest[] = [];

  readonly response: ListCompetitionsResponse = {
    items: [
      makeCompetition({
        id: 'coffee',
        title: 'Coffee for a Year',
        labels: [makeLabel('food-drink', 'Food & Drink', 6)],
        endDate: '2030-11-04',
        prizeValue: 480,
        trackingState: 'entered',
      }),
      makeCompetition({
        id: 'car',
        title: 'Win a Car',
        labels: [makeLabel('cars', 'Cars & Automotive', 2), makeLabel('tech', 'Tech & Gadgets', 4)],
        endDate: '2030-11-10',
        prizeValue: 32000,
        trackingState: 'neutral',
      }),
    ],
    total: 2,
    counts: { all: 2, neutral: 1, entered: 1, ignored: 0 },
    labelFacets: [],
  };

  listCompetitions(request: ListCompetitionsRequest) {
    this.listCalls.push(request);
    return of(this.response);
  }

  setTracking(request: SetTrackingRequest) {
    this.trackingCalls.push(request);
    if (this.failTracking) {
      return throwError(() => new Error('API unavailable'));
    }
    return of<SetTrackingResponse>({ competitionId: request.competitionId, state: request.state });
  }
}

import { computed, signal } from '@angular/core';
import { vi } from 'vitest';
import { of, throwError } from 'rxjs';
import type {
  AuthClient,
  AuthClientResult,
  AuthEvent,
  AuthOutcome,
  AuthSessionInfo,
  SignUpClientResult,
} from '@comperflow/auth';
import type {
  Competition,
  CompetitionLabel,
  CompetitionsSummaryRequest,
  CompetitionsSummaryResponse,
  LabelFacet,
  ListCompetitionsRequest,
  ListCompetitionsResponse,
  MeResponse,
  SetTrackingRequest,
  SetTrackingResponse,
} from '@comperflow/shared-models';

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
    entryQuestions: [],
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

/** Mirrors api_list_competitions: includes are OR-ed within a row and an exclusion wins. */
function passes(
  values: readonly string[],
  include: readonly string[] | undefined,
  exclude: readonly string[] | undefined,
): boolean {
  if (values.some((value) => exclude?.includes(value))) {
    return false;
  }
  const shown = include ?? [];
  return shown.length === 0 || values.some((value) => shown.includes(value));
}

/** The SQL matches every search word across the title, description and label names. */
function matchesSearch(competition: Competition, search: string): boolean {
  const haystack = [
    competition.title,
    competition.description,
    ...competition.labels.map((label) => `${label.name} ${label.slug}`),
  ]
    .join(' ')
    .toLowerCase();
  return search
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

/** In-memory implementation of the API service used by store and component specs. */
export class FakeCompetitionApi {
  failTracking = false;
  failSummary = false;
  readonly listCalls: ListCompetitionsRequest[] = [];
  readonly summaryCalls: CompetitionsSummaryRequest[] = [];
  readonly trackingCalls: SetTrackingRequest[] = [];

  response: ListCompetitionsResponse = {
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
    enteredValue: 480,
    labelFacets: [],
    routeFacets: [],
  };

  /** Filters, counts and facets the way api_list_competitions does, so specs see a filtered page. */
  listCompetitions(request: ListCompetitionsRequest) {
    this.listCalls.push(request);
    return of(this.evaluate(request));
  }
  /** The list's totals and facets without its rows, as POST /api/competitions/summary returns them. */
  competitionsSummary(request: CompetitionsSummaryRequest) {
    this.summaryCalls.push(request);
    if (this.failSummary) {
      return throwError(() => new Error('API unavailable'));
    }
    const { items: _items, ...summary } = this.evaluate(request);
    return of<CompetitionsSummaryResponse>(summary);
  }
  private evaluate(request: ListCompetitionsRequest): ListCompetitionsResponse {
    const searched = this.response.items.filter((item) => matchesSearch(item, request.search ?? ''));
    const chipped = searched.filter(
      (item) =>
        passes(item.labels.map((label) => label.slug), request.labels, request.excludeLabels) &&
        passes(
          item.competitionType ? [item.competitionType] : [],
          request.competitionTypes,
          request.excludeCompetitionTypes,
        ),
    );
    const items = chipped.filter(
      (item) =>
        !request.trackingState || request.trackingState === 'all' || item.trackingState === request.trackingState,
    );
    const counts = { all: chipped.length, neutral: 0, entered: 0, ignored: 0 };
    const labelFacets = new Map<string, number>();
    const routeFacets = new Map<string, number>();
    let enteredValue = 0;
    for (const item of chipped) {
      counts[item.trackingState] += 1;
      if (item.trackingState === 'entered') {
        enteredValue += item.prizeValue ?? 0;
      }
    }
    for (const item of searched) {
      for (const label of item.labels) {
        labelFacets.set(label.slug, (labelFacets.get(label.slug) ?? 0) + 1);
      }
      if (item.competitionType) {
        routeFacets.set(item.competitionType, (routeFacets.get(item.competitionType) ?? 0) + 1);
      }
    }
    const facets: LabelFacet[] = [...labelFacets].map(([label, count]) => ({
      label: label as LabelFacet['label'],
      count,
    }));
    return {
      items,
      total: items.length,
      counts,
      enteredValue,
      labelFacets: facets,
      routeFacets: [...routeFacets].map(([competitionType, count]) => ({ competitionType, count })),
    };
  }

  setTracking(request: SetTrackingRequest) {
    this.trackingCalls.push(request);
    if (this.failTracking) {
      return throwError(() => new Error('API unavailable'));
    }
    // The real API stores the state and returns the listing as stored.
    const stored = this.response.items.find((item) => item.id === request.competitionId);
    if (!stored) {
      return throwError(() => new Error('Unknown competition'));
    }
    const saved: SetTrackingResponse = { ...stored, trackingState: request.state };
    this.response = {
      ...this.response,
      items: this.response.items.map((item) => (item.id === saved.id ? saved : item)),
    };
    return of(saved);
  }
}

/** Stands in for AuthStore in component and store specs. Signed in by default. */
export class FakeAuthStore {
  readonly ready = signal(true);
  readonly settled = signal(true);
  readonly unavailable = signal(false);
  readonly recovery = signal(false);
  readonly userId = signal<string | null>('user-1');
  readonly avatarUrl = signal<string | null>(null);
  readonly name = signal<string | null>(null);
  readonly profile = signal<MeResponse | null>({ id: 'user-1', email: 'user@example.com', isAdmin: false });
  readonly isAuthenticated = computed(() => this.userId() !== null);
  readonly isAdmin = computed(() => this.profile()?.isAdmin === true);
  readonly email = computed(() => this.profile()?.email ?? null);
  readonly ok: AuthOutcome = { status: 'ok' };
  readonly checkEmail = (message: string): AuthOutcome => ({ status: 'check-email', message });
  readonly signIn = vi.fn((_email: string, _password: string) => of(this.ok));
  readonly signUp = vi.fn((_email: string, _password: string) =>
    of(this.checkEmail('We sent a link to confirm your email address. Open it to finish creating your account.')),
  );
  readonly signInWithProvider = vi.fn((_id: string) => of(this.ok));
  readonly resendConfirmation = vi.fn((_email: string) => of(this.checkEmail('We sent the confirmation link again.')));
  readonly requestPasswordReset = vi.fn((_email: string) =>
    of(this.checkEmail('If that address has an account, we sent a link to choose a new password.')),
  );
  readonly updatePassword = vi.fn((_password: string) => of(this.ok));
  readonly signOut = vi.fn(() => this.signedOut());

  signedOut(): void {
    this.userId.set(null);
    this.profile.set(null);
  }

  signedIn(isAdmin = false): void {
    this.userId.set('user-1');
    this.profile.set({ id: 'user-1', email: 'user@example.com', isAdmin });
  }
}

/** In-memory AuthClient that records calls and lets a spec fire auth events. */
export class FakeAuthClient implements AuthClient {
  session: AuthSessionInfo | null = null;
  signInResult: AuthClientResult = { error: null };
  signUpResult: SignUpClientResult = { error: null, hasSession: false };
  readonly calls: string[] = [];
  private listeners: ((event: AuthEvent, session: AuthSessionInfo | null) => void)[] = [];

  async signUp(email: string): Promise<SignUpClientResult> {
    this.calls.push(`signUp:${email}`);
    return this.signUpResult;
  }
  async signInWithPassword(email: string): Promise<AuthClientResult> {
    this.calls.push(`signIn:${email}`);
    if (!this.signInResult.error) {
      this.session = { accessToken: 'token-1', userId: 'user-1' };
    }
    return this.signInResult;
  }
  async signInWithOAuth(provider: string): Promise<AuthClientResult> {
    this.calls.push(`oauth:${provider}`);
    return { error: null };
  }
  async resendConfirmation(email: string): Promise<AuthClientResult> {
    this.calls.push(`resend:${email}`);
    return { error: null };
  }
  async resetPasswordForEmail(email: string): Promise<AuthClientResult> {
    this.calls.push(`reset:${email}`);
    return { error: null };
  }
  async updatePassword(): Promise<AuthClientResult> {
    this.calls.push('updatePassword');
    return { error: null };
  }
  async signOut(): Promise<AuthClientResult> {
    this.calls.push('signOut');
    this.session = null;
    return { error: null };
  }
  async getSession(): Promise<AuthSessionInfo | null> {
    return this.session;
  }
  onAuthStateChange(listener: (event: AuthEvent, session: AuthSessionInfo | null) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((entry) => entry !== listener);
    };
  }
  emit(event: AuthEvent, session: AuthSessionInfo | null): void {
    this.listeners.forEach((listener) => listener(event, session));
  }
}

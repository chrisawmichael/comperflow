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
} from '@comp-pulse/auth';
import type {
  Competition,
  CompetitionLabel,
  ListCompetitionsRequest,
  ListCompetitionsResponse,
  MeResponse,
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

/** Stands in for AuthService in component and store specs. Signed in by default. */
export class FakeAuthService {
  readonly ready = signal(true);
  readonly unavailable = signal(false);
  readonly recovery = signal(false);
  readonly userId = signal<string | null>('user-1');
  readonly profile = signal<MeResponse | null>({ id: 'user-1', email: 'user@example.com', isAdmin: false });
  readonly isAuthenticated = computed(() => this.userId() !== null);
  readonly isAdmin = computed(() => this.profile()?.isAdmin === true);
  readonly email = computed(() => this.profile()?.email ?? null);
  readonly ok: AuthOutcome = { ok: true };
  readonly signIn = vi.fn(async (_email: string, _password: string): Promise<AuthOutcome> => this.ok);
  readonly signUp = vi.fn(
    async (_email: string, _password: string): Promise<AuthOutcome> => ({ ok: true, checkEmail: true }),
  );
  readonly signInWithProvider = vi.fn(async (_id: string): Promise<AuthOutcome> => this.ok);
  readonly resendConfirmation = vi.fn(
    async (_email: string): Promise<AuthOutcome> => ({ ok: true, checkEmail: true }),
  );
  readonly requestPasswordReset = vi.fn(
    async (_email: string): Promise<AuthOutcome> => ({ ok: true, checkEmail: true }),
  );
  readonly updatePassword = vi.fn(async (_password: string): Promise<AuthOutcome> => this.ok);
  readonly rememberReturnUrl = vi.fn();
  readonly takeReturnUrl = vi.fn(() => '/');
  readonly signOut = vi.fn(async () => this.signedOut());

  whenReady(): Promise<void> {
    return Promise.resolve();
  }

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

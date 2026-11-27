import { TestBed } from '@angular/core/testing';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { ReviewStore } from '../app/store/review-store';
import { TermsStore } from '../app/store/terms-store';
import { FakeBackofficeApi, NO_FINDINGS } from './fixtures';

let api: FakeBackofficeApi;
let terms: TermsStore;

beforeEach(() => {
  api = new FakeBackofficeApi();
  TestBed.configureTestingModule({
    providers: [{ provide: BackofficeApiService, useValue: api }],
  });
  terms = TestBed.inject(TermsStore);
});

describe('TermsStore', () => {
  it('holds the findings of a read and never saves anything', () => {
    api.termsResponse = { source: 'text', findings: { ...NO_FINDINGS, endDate: '2030-06-30' } };
    terms.read({ competitionId: 'pending-1', text: 'Closes 30 June 2030' });
    expect(api.termsCalls).toEqual([{ competitionId: 'pending-1', text: 'Closes 30 June 2030' }]);
    expect(terms.loading()).toBe(false);
    expect(terms.source()).toBe('text');
    expect(terms.findings()?.endDate).toBe('2030-06-30');
    expect(api.reviewCalls).toHaveLength(0);
  });

  it('does not touch the draft', () => {
    const review = TestBed.inject(ReviewStore);
    review.load();
    api.termsResponse = { source: 'url', findings: { ...NO_FINDINGS, endDate: '2031-01-01', minAge: 21 } };
    terms.read({ competitionId: 'pending-1', termsUrl: 'https://example.com/terms' });
    expect(review.draft()?.minAge).toBe('');
    expect(review.dirty()).toBe(false);
    expect(api.reviewCalls).toHaveLength(0);
  });

  it('shows the API message, such as the paste-the-text hint for a PDF', () => {
    api.termsError = 'That link is a PDF (application/pdf). Paste the text of the terms instead.';
    terms.read({ competitionId: 'pending-1', termsUrl: 'https://example.com/terms.pdf' });
    expect(terms.loading()).toBe(false);
    expect(terms.error()).toContain('Paste the text');
    expect(terms.findings()).toBeNull();
  });

  it('forgets findings and errors on clear', () => {
    api.termsResponse = { source: 'url', findings: { ...NO_FINDINGS, endDate: '2030-06-30' } };
    terms.read({ competitionId: 'pending-1' });
    terms.clear();
    expect(terms.findings()).toBeNull();
    expect(terms.competitionId()).toBeNull();
  });

  it('starts a new read from a clean state', () => {
    api.termsError = 'boom';
    terms.read({ competitionId: 'pending-1' });
    expect(terms.error()).toBe('boom');
    api.termsError = null;
    terms.read({ competitionId: 'pending-1' });
    expect(terms.error()).toBeNull();
  });
});

import { TestBed } from '@angular/core/testing';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { ReviewStore } from '../app/store/review-store';
import { FakeBackofficeApi } from './fixtures';

let api: FakeBackofficeApi;
let store: ReviewStore;

beforeEach(() => {
  api = new FakeBackofficeApi();
  TestBed.configureTestingModule({
    providers: [{ provide: BackofficeApiService, useValue: api }],
  });
  store = TestBed.inject(ReviewStore);
});

describe('ReviewStore', () => {
  it('loads the queue, stats and audit trail, then selects the first listing', () => {
    store.load();

    expect(store.queue().map((item) => item.id)).toEqual(['pending-1', 'pending-2']);
    expect(store.stats()?.pending).toBe(2);
    expect(store.events()).toHaveLength(2);
    expect(store.selectedId()).toBe('pending-1');
    expect(store.draft()?.title).toContain('John Lewis');
    expect(api.detailCalls).toEqual(['pending-1']);
    expect(store.channels()).toHaveLength(1);
    expect(store.actions()).toEqual(['approve', 'reject']);
  });

  it('edits a draft and publishes the overrides with the approval', () => {
    store.load();
    store.updateDraft('title', 'Edited John Lewis giveaway');
    store.updateDraft('endDate', '2030-06-01');
    store.updateDraft('prizeValue', '1500');

    store.submit('approve');

    expect(api.reviewCalls).toHaveLength(1);
    expect(api.reviewCalls[0]).toMatchObject({
      competitionId: 'pending-1',
      action: 'approve',
      overrides: { title: 'Edited John Lewis giveaway', endDate: '2030-06-01', prizeValue: 1500 },
    });
    expect(store.notice()).toMatch(/now live/i);
    expect(store.queue().map((item) => item.id)).toEqual(['pending-2']);
    expect(store.stats()?.pending).toBe(1);
  });

  it('blocks approval without an end date before calling the API', () => {
    store.load();
    store.select('pending-2');

    expect(store.publishIssue()).toMatch(/end date is required/i);
    store.submit('approve');

    expect(api.reviewCalls).toHaveLength(0);
    expect(store.error()).toMatch(/end date is required/i);
  });

  it('rejects a listing and removes it from the pending queue', () => {
    store.load();
    store.submit('reject');

    expect(api.reviewCalls[0]).toMatchObject({ competitionId: 'pending-1', action: 'reject' });
    expect(store.notice()).toMatch(/rejected/i);
    expect(store.queue().map((item) => item.id)).toEqual(['pending-2']);
  });

  it('keeps the selection and surfaces the API message when a review fails', () => {
    store.load();
    api.failReview = true;

    store.submit('approve');

    expect(store.saving()).toBe(false);
    expect(store.error()).toBe('An end date is required before publishing');
    expect(store.selectedId()).toBe('pending-1');
    expect(store.queue()).toHaveLength(2);
  });

  it('filters the loaded queue locally and reloads when the status tab changes', () => {
    store.load();

    store.setSearch('dyson');
    expect(store.visibleQueue().map((item) => item.id)).toEqual(['pending-2']);

    store.setQueueFilter('live');
    expect(api.requestedStatuses).toEqual(['pending', 'live']);
    expect(store.queueFilter()).toBe('live');
    expect(store.search()).toBe('');
  });

  it('restores the original draft on reset', () => {
    store.load();
    const original = store.draft();

    store.updateDraft('title', 'Discarded edit');
    store.resetDraft();

    expect(store.draft()).toEqual(original);
  });
});

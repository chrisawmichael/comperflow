import { TestBed } from '@angular/core/testing';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { PublishedStore } from '../app/store/published-store';
import { ReviewStore } from '../app/store/review-store';
import { FakeBackofficeApi, makeCompetition } from './fixtures';

let api: FakeBackofficeApi;
let store: PublishedStore;

beforeEach(() => {
  api = new FakeBackofficeApi();
  api.queueResponse = {
    items: [
      makeCompetition({ id: 'live-1', status: 'live', title: 'Live one' }),
      makeCompetition({ id: 'live-2', status: 'live', title: 'Dyson Airwrap' }),
    ],
    total: 2,
  };
  TestBed.configureTestingModule({
    providers: [{ provide: BackofficeApiService, useValue: api }],
  });
  store = TestBed.inject(PublishedStore);
});

describe('PublishedStore', () => {
  it('loads live listings only', () => {
    store.load();
    expect(api.requestedStatuses).toEqual(['live']);
    expect(store.entities().map((item) => item.id)).toEqual(['live-1', 'live-2']);
  });

  it('filters the loaded list locally', () => {
    store.load();
    store.setSearch('dyson');
    expect(store.visible().map((item) => item.id)).toEqual(['live-2']);
  });

  it('saves edits with the save action and keeps the listing live', () => {
    store.load();
    store.select('live-1');
    expect(store.dirty()).toBe(false);
    store.updateDraft('title', 'Renamed');
    expect(store.dirty()).toBe(true);
    store.save();
    expect(api.reviewCalls[0]).toMatchObject({
      competitionId: 'live-1',
      action: 'save',
      overrides: { title: 'Renamed' },
    });
    expect(store.entities().find((item) => item.id === 'live-1')?.title).toBe('Renamed');
    expect(store.entities().find((item) => item.id === 'live-1')?.status).toBe('live');
    expect(store.dirty()).toBe(false);
    expect(store.notice()).toMatch(/saved/i);
  });

  it('saves the edited question list', () => {
    store.load();
    store.select('live-1');
    store.updateDraft('entryQuestions', [{ kind: 'question', question: 'Who?', answer: 'Lulu' }]);
    store.save();
    expect(api.reviewCalls[0]).toMatchObject({
      action: 'save',
      overrides: { entryQuestions: [{ kind: 'question', question: 'Who?', answer: 'Lulu' }] },
    });
    expect(store.entities().find((item) => item.id === 'live-1')?.entryQuestions).toHaveLength(1);
  });

  it('refuses to save a live listing without an end date', () => {
    store.load();
    store.select('live-1');
    store.updateDraft('endDate', '');
    store.save();
    expect(api.reviewCalls).toHaveLength(0);
    expect(store.error()).toMatch(/end date/i);
  });

  it('deletes only after confirmation', () => {
    store.load();
    store.select('live-1');
    store.confirmDelete();
    expect(api.deleteCalls).toHaveLength(0);

    store.requestDelete();
    expect(store.confirmingDelete()).toBe(true);
    store.cancelDelete();
    store.confirmDelete();
    expect(api.deleteCalls).toHaveLength(0);

    store.requestDelete();
    store.confirmDelete();
    expect(api.deleteCalls).toEqual(['live-1']);
    expect(store.entities().map((item) => item.id)).toEqual(['live-2']);
    expect(store.selectedId()).toBeNull();
    expect(store.notice()).toMatch(/deleted/i);
  });
  it('refreshes the header counts shown on the review screen after a delete', () => {
    store.load();
    TestBed.inject(ReviewStore).load();
    expect(TestBed.inject(ReviewStore).stats()?.live).toBe(10);
    api.statsResponse = { ...api.statsResponse, live: 9 };
    store.select('live-1');
    store.requestDelete();
    store.confirmDelete();
    expect(TestBed.inject(ReviewStore).stats()?.live).toBe(9);
  });
});

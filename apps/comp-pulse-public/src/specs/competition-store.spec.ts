import { TestBed } from '@angular/core/testing';
import { CompetitionApiService } from '../app/services/competition-api.service';
import { CompetitionStore } from '../app/store/competition-store';
import { FakeCompetitionApi } from './fixtures';

let api: FakeCompetitionApi;
let store: CompetitionStore;

beforeEach(() => {
  localStorage.clear();
  api = new FakeCompetitionApi();
  TestBed.configureTestingModule({
    providers: [{ provide: CompetitionApiService, useValue: api }],
  });
  store = TestBed.inject(CompetitionStore);
});

describe('CompetitionStore', () => {
  it('loads the catalogue and exposes tracking counts', () => {
    expect(store.hasCompetitions()).toBe(false);

    store.load();

    expect(api.listCalls).toHaveLength(1);
    expect(api.listCalls[0].limit).toBe(500);
    expect(store.hasCompetitions()).toBe(true);
    expect(store.competitions().map((item) => item.id)).toEqual(['coffee', 'car']);
    expect(store.counts()).toEqual({ all: 2, neutral: 1, entered: 1, ignored: 0 });
    expect(store.error()).toBeNull();
    expect(store.lastSyncedAt()).toBeInstanceOf(Date);
  });

  it('filters and sorts entirely through signals', () => {
    store.load();

    store.setSearch('coffee');
    expect(store.competitions()).toHaveLength(1);

    store.setSearch('');
    store.setCategory('cars');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'car' })]);

    store.setCategory('all');
    store.setTrackingFilter('entered');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'coffee' })]);

    store.setSort('title');
    expect(store.competitions()).toHaveLength(1);

    store.clearFilters();
    expect(store.activeFilterCount()).toBe(0);
    expect(store.competitions()).toHaveLength(2);
  });

  it('ignores unknown categories and sort values', () => {
    store.load();
    store.setCategory('not-real');
    store.setSort('made-up');
    expect(store.category()).toBe('all');
    expect(store.sort()).toBe('ending-soon');
  });

  it('advances tri-state tracking optimistically', () => {
    store.load();

    store.toggleTracking('car');
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('entered');
    expect(api.trackingCalls[0]).toEqual({
      userId: '00000000-0000-4000-8000-000000000001',
      competitionId: 'car',
      state: 'entered',
    });

    store.toggleTracking('car');
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('ignored');

    store.toggleTracking('car');
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('neutral');
    expect(api.trackingCalls.map((call) => call.state)).toEqual(['entered', 'ignored', 'neutral']);
  });

  it('rolls back the optimistic state when saving fails', () => {
    store.load();
    api.failTracking = true;

    store.toggleTracking('car');

    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('neutral');
    expect(store.error()).toMatch(/previous state has been restored/i);
  });

  it('stores the preferred layout', () => {
    store.setViewMode('tiles');
    expect(store.viewMode()).toBe('tiles');
    store.setViewMode('table');
    expect(store.viewMode()).toBe('table');
  });
});

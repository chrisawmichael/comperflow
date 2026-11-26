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
    store.toggleChip('labels', 'cars', 'include');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'car' })]);
    expect(store.activeFilterCount()).toBe(1);
    store.toggleChip('labels', 'cars', 'exclude');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'coffee' })]);
    store.toggleChip('labels', 'cars', 'exclude');
    expect(store.labelChips().size).toBe(0);
    store.setTrackingFilter('entered');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'coffee' })]);


    store.clearFilters();
    expect(store.activeFilterCount()).toBe(0);
    expect(store.competitions()).toHaveLength(2);
  });

  it('ignores unknown sort values', () => {
    store.load();
    store.setSort('made-up');
    expect(store.sort()).toBe('ending-soon');
    expect(api.listCalls).toHaveLength(1);
  });
  it('asks the API for the first page in the default order', () => {
    store.load();
    expect(api.listCalls[0]).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'asc' }));
  });
  it('re-requests from the API when the sort changes, and keeps the order it returns', () => {
    store.load();
    store.setSort('prize-value');
    expect(api.listCalls).toHaveLength(2);
    expect(api.listCalls[1]).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'desc' }));
    store.toggleSortDirection();
    expect(api.listCalls[2]).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'asc' }));
    expect(store.sortDirection()).toBe('asc');
    api.response = { ...api.response, items: [...api.response.items].reverse() };
    store.toggleSortDirection();
    expect(store.competitions().map((item) => item.id)).toEqual(['car', 'coffee']);
  });
  it('sortBy starts a new column in its default direction and flips the same column', () => {
    store.load();
    store.sortBy('ending-soon');
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'desc' }));
    store.sortBy('prize-value');
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'desc' }));
    store.sortBy('prize-value');
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'asc' }));
    store.sortBy('ending-soon');
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'asc' }));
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
  it('sets a tracking state directly, and skips the call when nothing changes', () => {
    store.load();
    store.setTracking('car', 'ignored');
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('ignored');
    expect(api.trackingCalls.at(-1)).toEqual(expect.objectContaining({ competitionId: 'car', state: 'ignored' }));
    const calls = api.trackingCalls.length;
    store.setTracking('car', 'ignored');
    expect(api.trackingCalls).toHaveLength(calls);
  });
  it('offers chips only for prize types and routes in the catalogue', () => {
    api.response = {
      ...api.response,
      items: api.response.items.map((item, index) =>
        index === 0 ? { ...item, competitionType: 'instagram', competitionTypeName: 'Instagram' } : item,
      ),
    };
    store.load();
    expect(store.labelOptions().map((option) => option.value)).toEqual(['cars', 'tech', 'food-drink']);
    expect(store.routeOptions()).toEqual([{ value: 'instagram', label: 'Instagram', count: 1, state: null }]);
    store.toggleChip('routes', 'instagram', 'exclude');
    expect(store.routeOptions()[0].state).toBe('exclude');
    expect(store.competitions().map((item) => item.id)).toEqual(['car']);
  });
});

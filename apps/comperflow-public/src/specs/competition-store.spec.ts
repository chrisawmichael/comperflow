import { Subject } from 'rxjs';
import type { ListCompetitionsResponse } from '@comperflow/shared-models';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthStore } from '@comperflow/auth';
import { CompetitionApiService } from '../app/services/competition-api.service';
import { CompetitionStore } from '../app/store/competition-store';
import { FakeAuthStore, FakeCompetitionApi, makeLabel } from './fixtures';

let api: FakeCompetitionApi;
let auth: FakeAuthStore;
let store: CompetitionStore;

beforeEach(() => {
  localStorage.clear();
  api = new FakeCompetitionApi();
  auth = new FakeAuthStore();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: CompetitionApiService, useValue: api },
      { provide: AuthStore, useValue: auth },
    ],
  });
  store = TestBed.inject(CompetitionStore);
});

/** Starts a load and lets the request effect run. */
function load(): void {
  store.load();
  TestBed.tick();
}

describe('CompetitionStore', () => {
  it('does not track for an anonymous visitor and says so', () => {
    load();
    auth.signedOut();
    TestBed.tick();
    expect(store.toggleTracking('car')).toBe(false);
    expect(store.setTracking('coffee', 'ignored')).toBe(false);
    expect(api.trackingCalls).toHaveLength(0);
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('neutral');
    expect(store.competitions().find((item) => item.id === 'coffee')?.trackingState).toBe('entered');
  });

  it('never sends a userId with list or tracking requests', () => {
    load();
    store.setTracking('car', 'entered');
    expect(api.listCalls[0]).not.toHaveProperty('userId');
    expect(api.trackingCalls[0]).not.toHaveProperty('userId');
  });

  it('waits for auth before the first load and loads only once', () => {
    auth.ready.set(false);
    load();
    expect(api.listCalls).toHaveLength(0);
    auth.ready.set(true);
    TestBed.tick();
    expect(api.listCalls).toHaveLength(1);
  });

  it('reloads the list when the signed-in user changes', () => {
    load();
    auth.signedOut();
    TestBed.tick();
    expect(api.listCalls).toHaveLength(2);
  });

  it('does nothing when the user changes before any page has asked for the list', () => {
    auth.signedOut();
    TestBed.tick();
    expect(api.listCalls).toHaveLength(0);
  });

  it('cancels a request in flight when the user changes', () => {
    const first = new Subject<ListCompetitionsResponse>();
    const second = new Subject<ListCompetitionsResponse>();
    const pending = [first, second];
    api.listCompetitions = (request) => {
      api.listCalls.push(request);
      return (pending.shift() ?? new Subject<ListCompetitionsResponse>()).asObservable();
    };
    load();
    auth.signedOut();
    TestBed.tick();
    expect(api.listCalls).toHaveLength(2);
    second.next({ ...api.response, items: [api.response.items[1]] });
    first.next({ ...api.response, items: [api.response.items[0]] });
    expect(store.competitions().map((item) => item.id)).toEqual(['car']);
  });

  it('loads the catalogue and exposes tracking counts', () => {
    expect(store.hasCompetitions()).toBe(false);

    load();

    expect(api.listCalls).toHaveLength(1);
    expect(api.listCalls[0].limit).toBe(500);
    expect(store.hasCompetitions()).toBe(true);
    expect(store.competitions().map((item) => item.id)).toEqual(['coffee', 'car']);
    expect(store.counts()).toEqual({ all: 2, neutral: 1, entered: 1, ignored: 0 });
    expect(store.error()).toBeNull();
    expect(store.lastSyncedAt()).toBeInstanceOf(Date);
  });

  it('filters and sorts entirely through signals', () => {
    load();

    store.setSearch('coffee');
    expect(store.competitions()).toHaveLength(1);

    store.setSearch('');
    store.toggleChip('labels', 'cars', 'cycle');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'car' })]);
    expect(store.activeFilterCount()).toBe(1);
    store.toggleChip('labels', 'cars', 'cycle');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'coffee' })]);
    store.toggleChip('labels', 'cars', 'cycle');
    expect(store.labelChips().size).toBe(0);
    store.setTrackingFilter('entered');
    expect(store.competitions()).toEqual([expect.objectContaining({ id: 'coffee' })]);


    store.clearFilters();
    expect(store.activeFilterCount()).toBe(0);
    expect(store.competitions()).toHaveLength(2);
  });

  it('asks the API for the first page in the default order', () => {
    load();
    expect(api.listCalls[0]).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'asc' }));
  });
  it('re-requests from the API when the sort changes, and keeps the order it returns', () => {
    load();
    store.setSort('prize-value');
    TestBed.tick();
    expect(api.listCalls).toHaveLength(2);
    expect(api.listCalls[1]).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'desc' }));
    store.toggleSortDirection();
    TestBed.tick();
    expect(api.listCalls[2]).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'asc' }));
    expect(store.sortDirection()).toBe('asc');
    api.response = { ...api.response, items: [...api.response.items].reverse() };
    store.toggleSortDirection();
    TestBed.tick();
    expect(store.competitions().map((item) => item.id)).toEqual(['car', 'coffee']);
  });
  it('sortBy starts a new column in its default direction and flips the same column', () => {
    load();
    store.sortBy('ending-soon');
    TestBed.tick();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'desc' }));
    store.sortBy('prize-value');
    TestBed.tick();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'desc' }));
    store.sortBy('prize-value');
    TestBed.tick();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'asc' }));
    store.sortBy('ending-soon');
    TestBed.tick();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'asc' }));
  });

  it('advances tri-state tracking optimistically', () => {
    load();

    store.toggleTracking('car');
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('entered');
    expect(api.trackingCalls[0]).toEqual({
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
    load();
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
    load();
    store.setTracking('car', 'ignored');
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('ignored');
    expect(api.trackingCalls.at(-1)).toEqual(expect.objectContaining({ competitionId: 'car', state: 'ignored' }));
    const calls = api.trackingCalls.length;
    store.setTracking('car', 'ignored');
    expect(api.trackingCalls).toHaveLength(calls);
  });
  it('keeps only the latest result when a second sort change overtakes the first request', () => {
    const first = new Subject<ListCompetitionsResponse>();
    const second = new Subject<ListCompetitionsResponse>();
    const pending = [first, second];
    api.listCompetitions = (request) => {
      api.listCalls.push(request);
      return (pending.shift() ?? new Subject<ListCompetitionsResponse>()).asObservable();
    };
    load();
    store.setSort('title');
    TestBed.tick();
    expect(api.listCalls).toHaveLength(2);
    second.next({ ...api.response, items: [api.response.items[1]] });
    first.next({ ...api.response, items: [api.response.items[0]] });
    expect(store.competitions().map((item) => item.id)).toEqual(['car']);
    expect(store.loading()).toBe(false);
  });
  it('offers a Books chip for a listing labelled books', () => {
    api.response = {
      ...api.response,
      items: api.response.items.map((item, index) =>
        index === 0 ? { ...item, labels: [makeLabel('books', 'Books', 14)] } : item,
      ),
    };
    load();
    expect(store.labelOptions().find((option) => option.value === 'books')).toMatchObject({ label: 'Books & Entertainment', count: 1 });
  });
  it('offers chips only for prize types and routes in the catalogue', () => {
    api.response = {
      ...api.response,
      items: api.response.items.map((item, index) =>
        index === 0 ? { ...item, competitionType: 'instagram', competitionTypeName: 'Instagram' } : item,
      ),
    };
    load();
    expect(store.labelOptions().map((option) => option.value)).toEqual(['cars', 'food-drink', 'tech']);
    expect(store.routeOptions()).toEqual([{ value: 'instagram', label: 'Instagram', count: 1, state: null }]);
    store.toggleChip('routes', 'instagram', 'exclude');
    expect(store.routeOptions()[0].state).toBe('exclude');
    expect(store.competitions().map((item) => item.id)).toEqual(['car']);
  });
});

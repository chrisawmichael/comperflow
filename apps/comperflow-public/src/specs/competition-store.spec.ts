import { Subject, of } from 'rxjs';
import type { Competition, ListCompetitionsResponse } from '@comperflow/shared-models';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthStore } from '@comperflow/auth';
import { CompetitionApiService } from '../app/services/competition-api.service';
import { CompetitionStore } from '../app/store/competition-store';
import { FakeAuthStore, FakeCompetitionApi } from './fixtures';

let api: FakeCompetitionApi;
let auth: FakeAuthStore;
let store: CompetitionStore;

beforeEach(() => {
  vi.useFakeTimers();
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

/** Runs the request a filter change starts, once its debounce has elapsed. */
function settle(): void {
  TestBed.tick();
  vi.advanceTimersByTime(400);
  TestBed.tick();
}

describe('CompetitionStore', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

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
    settle();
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
    settle();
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
    expect(store.total()).toBe(2);
    expect(store.counts()).toEqual({ all: 2, neutral: 1, entered: 1, ignored: 0 });
    expect(store.error()).toBeNull();
    expect(store.lastSyncedAt()).toBeInstanceOf(Date);
  });

  it('sends every filter to the API and shows the rows it returns', () => {
    load();

    store.setSearch('coffee');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ search: 'coffee' }));

    store.toggleChip('labels', 'cars', 'cycle');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ labels: ['cars'], excludeLabels: [] }));
    expect(store.activeFilterCount()).toBe(2);

    store.toggleChip('labels', 'cars', 'cycle');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ labels: [], excludeLabels: ['cars'] }));

    store.toggleChip('routes', 'instagram', 'exclude');
    settle();
    expect(api.listCalls.at(-1)).toEqual(
      expect.objectContaining({ competitionTypes: [], excludeCompetitionTypes: ['instagram'] }),
    );
    store.toggleChip('routes', 'instagram', 'exclude');
    store.toggleChip('labels', 'cars', 'cycle');

    store.setTrackingFilter('entered');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ trackingState: 'entered' }));

    store.clearFilters();
    settle();
    expect(store.activeFilterCount()).toBe(0);
    expect(api.listCalls.at(-1)).toEqual(
      expect.objectContaining({ search: '', labels: [], excludeLabels: [], trackingState: 'all' }),
    );
  });

  it('waits for a typing pause, and sends a flush at once', () => {
    load();
    const before = api.listCalls.length;

    store.setSearch('c');
    TestBed.tick();
    store.setSearch('co');
    vi.advanceTimersByTime(200);
    TestBed.tick();
    expect(api.listCalls).toHaveLength(before);

    store.flushFilters();
    TestBed.tick();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ search: 'co' }));
    expect(api.listCalls).toHaveLength(before + 1);
  });

  it('coalesces rapid chip clicks into one request, and a flush with nothing new sends nothing', () => {
    load();
    const before = api.listCalls.length;

    store.toggleChip('labels', 'cars', 'cycle');
    store.toggleChip('labels', 'tech', 'cycle');
    store.toggleChip('routes', 'instagram', 'cycle');
    vi.advanceTimersByTime(200);
    TestBed.tick();

    expect(api.listCalls).toHaveLength(before + 1);
    expect(api.listCalls.at(-1)).toEqual(
      expect.objectContaining({ labels: ['cars', 'tech'], competitionTypes: ['instagram'] }),
    );

    store.flushFilters();
    TestBed.tick();
    expect(api.listCalls).toHaveLength(before + 1);
  });

  it('takes the total, counts and facets from the server, not from the rows it downloaded', () => {
    const server: ListCompetitionsResponse = {
      items: api.response.items.slice(0, 1),
      total: 420,
      counts: { all: 420, neutral: 300, entered: 100, ignored: 20 },
      enteredValue: 12500,
      labelFacets: [{ label: 'food-drink', count: 40 }],
      routeFacets: [{ competitionType: 'instagram', count: 25 }],
    };
    api.listCompetitions = (request) => {
      api.listCalls.push(request);
      return of(server);
    };
    load();

    expect(store.competitions()).toHaveLength(1);
    expect(store.total()).toBe(420);
    expect(store.counts()).toEqual({ all: 420, neutral: 300, entered: 100, ignored: 20 });
    expect(store.labelOptions()).toEqual([
      expect.objectContaining({ value: 'food-drink', label: 'Food & Drink', count: 40 }),
    ]);
    expect(store.routeOptions()).toEqual([
      expect.objectContaining({ value: 'instagram', label: 'Instagram', count: 25 }),
    ]);
  });

  it('keeps a chip that is set even when the server has no facet count for it', () => {
    api.listCompetitions = (request) => {
      api.listCalls.push(request);
      return of({ ...api.response, labelFacets: [], routeFacets: [] });
    };
    load();

    expect(store.labelOptions()).toEqual([]);
    store.toggleChip('routes', 'instagram', 'cycle');
    expect(store.routeOptions()).toEqual([
      { value: 'instagram', label: 'Instagram', count: 0, state: 'include' },
    ]);
  });

  it('asks the API for the first page in the default order', () => {
    load();
    expect(api.listCalls[0]).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'asc' }));
  });
  it('re-requests from the API when the sort changes, and keeps the order it returns', () => {
    load();
    store.setSort('prize-value');
    settle();
    expect(api.listCalls).toHaveLength(2);
    expect(api.listCalls[1]).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'desc' }));
    store.toggleSortDirection();
    settle();
    expect(api.listCalls[2]).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'asc' }));
    expect(store.sortDirection()).toBe('asc');
    api.response = { ...api.response, items: [...api.response.items].reverse() };
    store.toggleSortDirection();
    settle();
    expect(store.competitions().map((item) => item.id)).toEqual(['car', 'coffee']);
  });
  it('sortBy starts a new column in its default direction and flips the same column', () => {
    load();
    store.sortBy('ending-soon');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'desc' }));
    store.sortBy('prize-value');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'desc' }));
    store.sortBy('prize-value');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'prize-value', sortDirection: 'asc' }));
    store.sortBy('ending-soon');
    settle();
    expect(api.listCalls.at(-1)).toEqual(expect.objectContaining({ sort: 'ending-soon', sortDirection: 'asc' }));
  });

  it('advances tri-state tracking from the server reply', () => {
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
  it('does not change the row before the server replies, then replaces it with the stored listing', () => {
    load();
    const reply = new Subject<Competition>();
    api.setTracking = (request) => {
      api.trackingCalls.push(request);
      return reply.asObservable();
    };
    const before = store.competitions().find((item) => item.id === 'car');
    store.setTracking('car', 'entered');
    expect(api.trackingCalls).toHaveLength(1);
    expect(store.competitions().find((item) => item.id === 'car')).toBe(before);
    expect(store.counts().entered).toBe(1);
    const stored = { ...before as Competition, trackingState: 'entered' as const, title: 'Win a Car (server copy)' };
    reply.next(stored);
    expect(store.competitions().find((item) => item.id === 'car')).toBe(stored);
    expect(store.competitions().find((item) => item.id === 'coffee')?.trackingState).toBe('entered');
    expect(store.competitions()).toHaveLength(2);
  });
  it('applies the summary the server returns after a change, without re-fetching the list', () => {
    load();
    store.setSearch('car');
    settle();
    const listsBefore = api.listCalls.length;
    store.setTracking('car', 'entered');
    expect(api.summaryCalls).toHaveLength(1);
    expect(api.summaryCalls[0]).toEqual({
      search: 'car',
      labels: [],
      excludeLabels: [],
      competitionTypes: [],
      excludeCompetitionTypes: [],
      trackingState: 'all',
    });
    expect(store.counts()).toEqual({ all: 1, neutral: 0, entered: 1, ignored: 0 });
    expect(store.total()).toBe(1);
    settle();
    expect(api.listCalls).toHaveLength(listsBefore);
  });
  it('updates the totals, tab counts and facets from the summary', () => {
    load();
    api.competitionsSummary = (request) => {
      api.summaryCalls.push(request);
      return of({
        total: 7,
        counts: { all: 9, neutral: 3, entered: 4, ignored: 2 },
        enteredValue: 32480,
        labelFacets: [{ label: 'cars', count: 5 }],
        routeFacets: [{ competitionType: 'online-form', count: 6 }],
      });
    };
    store.setTracking('car', 'entered');
    expect(store.total()).toBe(7);
    expect(store.counts()).toEqual({ all: 9, neutral: 3, entered: 4, ignored: 2 });
    expect(store.enteredValue()).toBe(32480);
    expect(store.labelFacets()).toEqual([{ label: 'cars', count: 5 }]);
    expect(store.routeFacets()).toEqual([{ competitionType: 'online-form', count: 6 }]);
  });
  it('removes the row on a filtered tracking tab when it no longer matches', () => {
    load();
    store.setTrackingFilter('entered');
    settle();
    expect(store.competitions().map((item) => item.id)).toEqual(['coffee']);
    const lists = api.listCalls.length;
    store.setTracking('coffee', 'ignored');
    expect(store.competitions()).toEqual([]);
    expect(api.summaryCalls.at(-1)).toEqual(expect.objectContaining({ trackingState: 'entered' }));
    expect(store.counts()).toEqual({ all: 2, neutral: 1, entered: 0, ignored: 1 });
    expect(store.total()).toBe(0);
    settle();
    expect(api.listCalls).toHaveLength(lists);
  });
  it('changes nothing and shows the error when saving fails', () => {
    load();
    api.failTracking = true;
    const rows = store.competitions();
    const counts = store.counts();
    store.toggleTracking('car');
    expect(store.competitions()).toBe(rows);
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('neutral');
    expect(store.counts()).toBe(counts);
    expect(api.summaryCalls).toHaveLength(0);
    expect(store.trackingPending()).toEqual([]);
    expect(store.error()).toMatch(/could not be saved/i);
  });
  it('disables the control for a listing while its change is in flight', () => {
    load();
    const replies = new Map<string, Subject<Competition>>([
      ['car', new Subject<Competition>()],
      ['coffee', new Subject<Competition>()],
    ]);
    api.setTracking = (request) => {
      api.trackingCalls.push(request);
      return (replies.get(request.competitionId) as Subject<Competition>).asObservable();
    };
    store.setTracking('car', 'entered');
    expect(store.trackingPending()).toEqual(['car']);
    // A double click or a keypress while in flight sends nothing and still counts as handled.
    expect(store.toggleTracking('car')).toBe(true);
    expect(store.setTracking('car', 'ignored')).toBe(true);
    expect(api.trackingCalls).toHaveLength(1);
    // Another listing is not blocked.
    store.setTracking('coffee', 'ignored');
    expect(api.trackingCalls).toHaveLength(2);
    expect(store.trackingPending()).toEqual(['car', 'coffee']);
    const car = store.competitions().find((item) => item.id === 'car') as Competition;
    replies.get('car')?.next({ ...car, trackingState: 'entered' });
    expect(store.trackingPending()).toEqual(['coffee']);
  });
  it('releases the control when saving fails', () => {
    load();
    const reply = new Subject<Competition>();
    api.setTracking = (request) => {
      api.trackingCalls.push(request);
      return reply.asObservable();
    };
    store.setTracking('car', 'entered');
    reply.error(new Error('API unavailable'));
    expect(store.trackingPending()).toEqual([]);
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('neutral');
    expect(store.error()).toMatch(/could not be saved/i);
  });
  it('keeps the confirmed row and the old totals when the summary fails, and says so', () => {
    load();
    api.failSummary = true;
    const counts = store.counts();
    store.setTracking('car', 'entered');
    expect(store.competitions().find((item) => item.id === 'car')?.trackingState).toBe('entered');
    expect(store.counts()).toBe(counts);
    expect(store.error()).toMatch(/saved, but the totals could not be refreshed/i);
    expect(store.trackingPending()).toEqual([]);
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
    settle();
    expect(api.listCalls).toHaveLength(2);
    second.next({ ...api.response, items: [api.response.items[1]] });
    first.next({ ...api.response, items: [api.response.items[0]] });
    expect(store.competitions().map((item) => item.id)).toEqual(['car']);
    expect(store.loading()).toBe(false);
  });
});

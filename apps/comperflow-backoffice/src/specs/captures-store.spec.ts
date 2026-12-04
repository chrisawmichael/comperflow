import { TestBed } from '@angular/core/testing';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { CapturesStore } from '../app/store/captures-store';
import { FakeBackofficeApi, makeCapture } from './fixtures';

let api: FakeBackofficeApi;
let store: CapturesStore;

beforeEach(() => {
  api = new FakeBackofficeApi();
  TestBed.configureTestingModule({ providers: [{ provide: BackofficeApiService, useValue: api }] });
  store = TestBed.inject(CapturesStore);
});

describe('CapturesStore', () => {
  it('loads failed captures by default with counts and failedCount', () => {
    store.load();
    expect(api.captureRequests[0]).toEqual({ status: 'failed', limit: 50 });
    expect(store.items()).toHaveLength(1);
    expect(store.counts().done).toBe(4);
    expect(store.failedCount()).toBe(1);
    expect(store.loading()).toBe(false);
  });

  it('reloads for the chosen status filter', () => {
    api.captureItems = [makeCapture(), makeCapture({ id: 'cap-2', status: 'done', error: null })];
    store.setStatus('all');
    expect(api.captureRequests.at(-1)).toEqual({ status: 'all', limit: 50 });
    expect(store.items()).toHaveLength(2);
    store.setStatus('done');
    expect(store.items().map((item) => item.id)).toEqual(['cap-2']);
  });

  it('retries a capture and refreshes the list and counts', () => {
    store.load();
    store.retry('cap-1');
    expect(api.retryCalls).toEqual(['cap-1']);
    expect(store.items()).toHaveLength(0);
    expect(store.failedCount()).toBe(0);
    expect(store.notice()).toContain('again');
    expect(store.busyId()).toBeNull();
  });

  it('clears a capture and refreshes the list and counts', () => {
    store.load();
    store.clear('cap-1');
    expect(api.clearCalls).toEqual(['cap-1']);
    expect(store.items()).toHaveLength(0);
    expect(store.failedCount()).toBe(0);
  });

  it('fetches page text only when asked, and can hide it', () => {
    store.load();
    expect(api.capturePageCalls).toEqual([]);
    store.loadPage('cap-1');
    expect(api.capturePageCalls).toEqual(['cap-1']);
    expect(store.pageText()['cap-1']).toBe('Page text of the capture');
    store.hidePage('cap-1');
    expect(store.pageText()['cap-1']).toBeUndefined();
  });

  it('shows the API message when loading fails', () => {
    api.captureError = 'The report is unavailable';
    store.load();
    expect(store.error()).toContain('unavailable');
    expect(store.loading()).toBe(false);
  });
});

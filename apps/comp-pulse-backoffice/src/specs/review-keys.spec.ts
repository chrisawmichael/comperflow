import { TestBed } from '@angular/core/testing';
import { reviewKeyAction } from '../app/keyboard/review-keys';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { ReviewStore } from '../app/store/review-store';
import { FakeBackofficeApi, makeCompetition } from './fixtures';

function key(key: string, init: KeyboardEventInit = {}, target?: HTMLElement): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  if (target) {
    Object.defineProperty(event, 'target', { value: target });
  }
  return event;
}

describe('reviewKeyAction', () => {
  it('maps Ctrl/Cmd+Enter to approve and Ctrl/Cmd+Backspace or Delete to reject', () => {
    expect(reviewKeyAction(key('Enter', { ctrlKey: true }))).toBe('approve');
    expect(reviewKeyAction(key('Enter', { metaKey: true }))).toBe('approve');
    expect(reviewKeyAction(key('Backspace', { ctrlKey: true }))).toBe('reject');
    expect(reviewKeyAction(key('Backspace', { metaKey: true }))).toBe('reject');
    expect(reviewKeyAction(key('Delete'))).toBe('reject');
  });
  it('ignores plain keys, held keys and anything typed into a field', () => {
    expect(reviewKeyAction(key('Enter'))).toBeNull();
    expect(reviewKeyAction(key('Backspace'))).toBeNull();
    expect(reviewKeyAction(key('Enter', { ctrlKey: true, repeat: true }))).toBeNull();
    const input = document.createElement('input');
    expect(reviewKeyAction(key('Enter', { ctrlKey: true }, input))).toBeNull();
    expect(reviewKeyAction(key('Delete', {}, document.createElement('textarea')))).toBeNull();
  });
});

describe('ReviewStore.shortcut', () => {
  let api: FakeBackofficeApi;
  let store: ReviewStore;
  beforeEach(() => {
    api = new FakeBackofficeApi();
    api.queueResponse = {
      items: [
        makeCompetition({ id: 'a', title: 'A' }),
        makeCompetition({ id: 'b', title: 'B' }),
        makeCompetition({ id: 'c', title: 'C' }),
      ],
      total: 3,
    };
    TestBed.configureTestingModule({ providers: [{ provide: BackofficeApiService, useValue: api }] });
    store = TestBed.inject(ReviewStore);
    store.load();
  });
  it('approves and opens the next pending listing, not the first', () => {
    store.select('b');
    expect(store.shortcut('approve')).toBe(true);
    expect(api.reviewCalls.at(-1)).toMatchObject({ competitionId: 'b', action: 'approve' });
    expect(store.selectedId()).toBe('c');
  });
  it('rejects the last listing and falls back to the one above', () => {
    store.select('c');
    expect(store.shortcut('reject')).toBe(true);
    expect(api.reviewCalls.at(-1)).toMatchObject({ competitionId: 'c', action: 'reject' });
    expect(store.selectedId()).toBe('b');
  });
  it('does nothing for a listing that is not pending', () => {
    api.queueResponse = { items: [makeCompetition({ id: 'live-1', status: 'live' })], total: 1 };
    store.refresh();
    store.select('live-1');
    expect(store.shortcut('reject')).toBe(false);
    expect(api.reviewCalls).toHaveLength(0);
  });
});

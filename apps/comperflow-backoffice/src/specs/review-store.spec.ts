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

/** Lets the detail resource run its effect and resolve. */
async function settle(): Promise<void> {
  TestBed.tick();
  await Promise.resolve();
  await Promise.resolve();
  TestBed.tick();
}
describe('ReviewStore', () => {
  it('loads the queue and stats, then selects the first listing', async () => {
    store.load();

    expect(store.entities().map((item) => item.id)).toEqual(['pending-1', 'pending-2']);
    expect(store.stats()?.pending).toBe(2);
    expect(store.stats()?.forumSources).toBe(4);
    expect(store.selectedId()).toBe('pending-1');
    expect(store.draft()?.title).toContain('John Lewis');
    expect(store.loadingChannels()).toBe(true);
    await settle();
    expect(store.loadingChannels()).toBe(false);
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
    expect(store.entities().map((item) => item.id)).toEqual(['pending-2']);
    expect(store.stats()?.pending).toBe(1);
  });

  it('sends the edited question list with the approval', () => {
    store.load();
    store.updateDraft('entryQuestions', [
      { kind: 'question', question: ' Who? ', answer: 'Lulu' },
      { kind: 'tiebreaker', question: 'In 10 words', answer: '' },
    ]);
    store.submit('approve');
    expect(api.reviewCalls[0].overrides?.entryQuestions).toEqual([
      { kind: 'question', question: 'Who?', answer: 'Lulu' },
      { kind: 'tiebreaker', question: 'In 10 words', answer: null },
    ]);
  });

  it('approves a listing that has no end date', () => {
    store.load();
    store.select('pending-2');
    expect(store.publishIssue()).toBeNull();
    store.submit('approve');
    expect(api.reviewCalls[0]).toMatchObject({ competitionId: 'pending-2', action: 'approve' });
    expect(store.error()).toBeNull();
  });

  it('rejects a listing and removes it from the pending queue', () => {
    store.load();
    store.submit('reject');

    expect(api.reviewCalls[0]).toMatchObject({ competitionId: 'pending-1', action: 'reject' });
    expect(store.notice()).toMatch(/rejected/i);
    expect(store.entities().map((item) => item.id)).toEqual(['pending-2']);
  });

  it('keeps the selection and surfaces the API message when a review fails', () => {
    store.load();
    api.failReview = true;

    store.submit('approve');

    expect(store.saving()).toBe(false);
    expect(store.error()).toBe('The review failed');
    expect(store.selectedId()).toBe('pending-1');
    expect(store.entities()).toHaveLength(2);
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

  it('saves edits without changing the status or leaving the queue', () => {
    store.load();
    expect(store.dirty()).toBe(false);
    store.updateDraft('title', 'Tweaked title');
    expect(store.dirty()).toBe(true);
    store.saveEdits();
    expect(api.reviewCalls[0]).toMatchObject({
      competitionId: 'pending-1',
      action: 'save',
      overrides: { title: 'Tweaked title' },
    });
    expect(store.entities().map((item) => item.id)).toEqual(['pending-1', 'pending-2']);
    expect(store.entities()[0].title).toBe('Tweaked title');
    expect(store.entities()[0].status).toBe('pending');
    expect(store.dirty()).toBe(false);
    expect(store.notice()).toMatch(/saved/i);
  });

  it('saves every detail field and returns to a clean draft', () => {
    store.load();
    store.updateDraft('drawDate', '2030-06-01');
    store.updateDraft('winnersCount', '2');
    store.updateDraft('purchaseRequired', 'no');
    store.updateDraft('entryRequirements', 'Follow us\nShare');
    store.updateDraft('entryFrequency', '');
    store.saveEdits();
    expect(api.reviewCalls[0].overrides).toMatchObject({
      drawDate: '2030-06-01',
      winnersCount: 2,
      purchaseRequired: false,
      entryRequirements: ['Follow us', 'Share'],
      entryFrequency: null,
    });
    expect(store.entities()[0].drawDate).toBe('2030-06-01');
    expect(store.entities()[0].entryFrequency).toBeNull();
    expect(store.draft()?.winnersCount).toBe('2');
    expect(store.dirty()).toBe(false);
  });
  it('blocks saving an invalid number or date, even for a pending listing', () => {
    store.load();
    store.updateDraft('minAge', '200');
    expect(store.detailIssue()).toMatch(/minimum age/i);
    store.saveEdits();
    expect(api.reviewCalls).toHaveLength(0);
    expect(store.error()).toMatch(/minimum age/i);
    store.updateDraft('minAge', '');
    store.updateDraft('drawDate', 'soon');
    store.saveEdits();
    expect(api.reviewCalls).toHaveLength(0);
  });
  it('approves with no detail beyond title and URL', () => {
    store.load();
    store.submit('approve');
    expect(api.reviewCalls[0]).toMatchObject({ action: 'approve' });
    expect(store.error()).toBeNull();
  });
  it('applies a bulk action to every ticked listing, with or without an end date', () => {
    store.load();
    expect(store.bulkActions()).toEqual(['approve', 'reject']);
    store.toggleAllVisible();
    expect(store.checkedVisible().map((item) => item.id)).toEqual(['pending-1', 'pending-2']);
    store.submitBulk('approve');
    expect(api.reviewCalls.map((call) => call.competitionId)).toEqual(['pending-1', 'pending-2']);
    expect(api.reviewCalls[0].overrides).toBeUndefined();
    expect(store.notice()).toMatch(/2 listings/i);
    expect(store.checkedIds().size).toBe(0);
    expect(store.bulkRunning()).toBe(false);
  });

  it('drops the ticks of listings a reload no longer returns', () => {
    store.load();
    store.toggleAllVisible();
    api.queueResponse = { items: [api.queueResponse.items[1]], total: 1 };
    store.refresh();
    expect([...store.checkedIds()]).toEqual(['pending-2']);
  });

  it('ends a bulk run with one outcome: notice, cleared ticks and bulkRunning off', () => {
    store.load();
    store.toggleAllVisible();
    api.failReview = true;
    store.submitBulk('reject');
    expect(store.bulkRunning()).toBe(false);
    expect(store.checkedIds().size).toBe(0);
    expect(store.notice()).toMatch(/0 listings/i);
  });

  it('bulk-approves a listing that has no end date', () => {
    store.load();
    store.toggleChecked('pending-2');
    store.submitBulk('approve');
    expect(api.reviewCalls.map((call) => call.competitionId)).toEqual(['pending-2']);
    expect(store.error()).toBeNull();
  });

  it('clears the ticks when the tab changes and toggles all off again', () => {
    store.load();
    store.toggleAllVisible();
    expect(store.allVisibleChecked()).toBe(true);
    store.toggleAllVisible();
    expect(store.checkedVisible()).toHaveLength(0);
    store.toggleChecked('pending-1');
    store.setQueueFilter('live');
    expect(store.checkedIds().size).toBe(0);
  });

  it('loads the forum threads a listing was captured from', async () => {
    api.forums = [
      {
        id: 'cf-1',
        forumId: 'f-1',
        forumSlug: 'mse',
        forumName: 'MoneySavingExpert',
        threadUrl: 'https://forums.example.com/thread/1',
        threadTitle: 'E: 21/12 (MD) Win a thing',
        discoveredAt: '2026-11-25T16:17:46.000Z',
      },
    ];
    store.load();
    await settle();
    expect(store.forums().map((forum) => forum.forumName)).toEqual(['MoneySavingExpert']);
    store.select('pending-2');
    await settle();
    expect(store.forums()).toHaveLength(1);
  });

  it('loads the pages a listing was captured from, whatever the page type', async () => {
    api.capturePages = [
      {
        id: 'cap-9',
        pageUrl: 'https://forums.example.com/thread/9',
        pageTitle: 'E: 11/12 Win a book',
        pageType: 'competition',
        status: 'done',
        capturedAt: '2026-12-04T13:07:00.000Z',
      },
    ];
    store.load();
    await settle();
    expect(store.capturePages().map((page) => page.pageUrl)).toEqual(['https://forums.example.com/thread/9']);
    expect(api.competitionCapturesCalls.at(-1)).toBe(store.selectedId());
  });

  it('shows a forum thread that was also a capture page once, with the forum name', async () => {
    api.capturePages = [
      {
        id: 'cap-1',
        pageUrl: 'https://forums.example.com/thread/1#latest',
        pageTitle: 'E: 21/12 Win a thing — Forum',
        pageType: 'forum',
        status: 'done',
        capturedAt: '2026-12-04T13:37:00.000Z',
      },
    ];
    api.forums = [
      {
        id: 'cf-1',
        forumId: 'f-1',
        forumSlug: 'mse',
        forumName: 'MoneySavingExpert',
        threadUrl: 'https://forums.example.com/thread/1',
        threadTitle: 'E: 21/12 Win a thing — Forum',
        discoveredAt: '2026-12-04T13:37:00.000Z',
      },
      {
        id: 'cf-2',
        forumId: 'f-1',
        forumSlug: 'mse',
        forumName: 'MoneySavingExpert',
        threadUrl: 'https://forums.example.com/thread/2',
        threadTitle: 'An older thread',
        discoveredAt: '2026-11-01T09:00:00.000Z',
      },
    ];
    store.load();
    await settle();
    expect(store.capturedFrom().map((row) => [row.label, row.url, row.capturedAt])).toEqual([
      ['MoneySavingExpert', 'https://forums.example.com/thread/1#latest', '2026-12-04T13:37:00.000Z'],
      ['MoneySavingExpert', 'https://forums.example.com/thread/2', null],
    ]);
  });

  it('restores the original draft on reset', () => {
    store.load();
    const original = store.draft();

    store.updateDraft('title', 'Discarded edit');
    store.resetDraft();

    expect(store.draft()).toEqual(original);
  });
  describe('permanent delete', () => {
    function useStatus(status: 'live' | 'rejected' | 'archived'): void {
      api.queueResponse = {
        items: api.queueResponse.items.map((item) => ({ ...item, status })),
        total: api.queueResponse.total,
      };
    }
    it('requires the confirmation step', () => {
      store.load();
      store.confirmDelete();
      store.requestDelete();
      store.cancelDelete();
      store.confirmDelete();
      expect(api.deleteCalls).toEqual([]);
      store.requestDelete();
      store.confirmDelete();
      expect(api.deleteCalls).toEqual(['pending-1']);
    });
    it('deletes only the selected listing and opens the next one', () => {
      store.load();
      store.select('pending-2');
      store.requestDelete();
      store.confirmDelete();
      expect(api.deleteCalls).toEqual(['pending-2']);
      expect(store.entities().map((item) => item.id)).toEqual(['pending-1']);
      expect(store.selectedId()).toBe('pending-1');
      expect(store.notice()).toMatch(/deleted/i);
    });
    it('opens the following listing after deleting the first', () => {
      store.load();
      store.requestDelete();
      store.confirmDelete();
      expect(store.selectedId()).toBe('pending-2');
    });
    it('selects nothing after deleting the only listing', () => {
      store.load();
      store.select('pending-2');
      store.requestDelete();
      store.confirmDelete();
      store.requestDelete();
      store.confirmDelete();
      expect(store.entities()).toEqual([]);
      expect(store.selectedId()).toBeNull();
    });
    it('refreshes the header counts', () => {
      store.load();
      store.requestDelete();
      store.confirmDelete();
      expect(store.stats()?.pending).toBe(1);
    });
    it.each(['live', 'rejected', 'archived'] as const)('deletes a %s listing and refreshes its count', (status) => {
      useStatus(status);
      store.load();
      const before = store.stats()?.[status] ?? 0;
      store.requestDelete();
      store.confirmDelete();
      expect(api.deleteCalls).toEqual(['pending-1']);
      expect(store.stats()?.[status]).toBe(before - 1);
      expect(store.selectedId()).toBe('pending-2');
    });
    it('drops the confirmation when another listing is selected', () => {
      store.load();
      store.requestDelete();
      store.select('pending-2');
      expect(store.confirmingDelete()).toBe(false);
      store.confirmDelete();
      expect(api.deleteCalls).toEqual([]);
    });
    it('blocks the reject shortcut while confirming', () => {
      store.load();
      store.requestDelete();
      expect(store.shortcut('reject')).toBe(false);
      expect(api.reviewCalls).toEqual([]);
    });
    it('keeps the selection and reports the error when the delete fails', () => {
      api.failDelete = true;
      store.load();
      store.requestDelete();
      store.confirmDelete();
      expect(store.selectedId()).toBe('pending-1');
      expect(store.error()).not.toBeNull();
      expect(store.confirmingDelete()).toBe(false);
      expect(store.deleting()).toBe(false);
    });
  });
});

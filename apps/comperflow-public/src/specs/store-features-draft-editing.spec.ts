// Spec for libs/store-features/with-draft-editing.ts. Libs have no test target; specs for them run under test:public.
import { TestBed } from '@angular/core/testing';
import { computed } from '@angular/core';
import { patchState, signalStore, withComputed, withFeature, withMethods, withState } from '@ngrx/signals';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { withDraftEditing, withMessages } from '@comperflow/store-features';

interface Item {
  id: string;
  title: string;
}
interface Draft {
  title: string;
}

let saveCalls: Draft[];
let saveResult: () => Observable<Item>;
let validateIssue: string | null;

const TestStore = signalStore(
  withState<{ list: readonly Item[] }>({ list: [{ id: 'a', title: 'Alpha' }] }),
  withComputed(({ list }) => ({ items: computed(() => list()) })),
  withMessages(),
  withFeature((store) =>
    withDraftEditing<Item, Draft>({
      items: store.items,
      applySaved: (saved) => {
        patchState(store, { list: store.list().map((item) => (item.id === saved.id ? saved : item)) });
      },
      toDraft: (item) => ({ title: item.title }),
      validate: () => validateIssue,
      save: (_item, draft) => {
        saveCalls.push(draft);
        return saveResult();
      },
    }),
  ),
);

let store: InstanceType<typeof TestStore>;

beforeEach(() => {
  saveCalls = [];
  validateIssue = null;
  saveResult = () => of({ id: 'a', title: 'Renamed' });
  store = TestBed.configureTestingModule({ providers: [TestStore] }).inject(TestStore);
  store.openDraft('a');
});

describe('withDraftEditing', () => {
  it('flips dirty on edit and clears it on reset', () => {
    expect(store.dirty()).toBe(false);
    store.updateDraft('title', 'Changed');
    expect(store.dirty()).toBe(true);
    store.resetDraft();
    expect(store.dirty()).toBe(false);
  });

  it('blocks the save without calling save when validation fails', () => {
    validateIssue = 'Needs an end date';
    store.saveDraft();
    expect(saveCalls).toHaveLength(0);
    expect(store.error()).toBe('Needs an end date');
    expect(store.saving()).toBe(false);
  });

  it('replaces the item and draft and sets the notice on success', () => {
    store.updateDraft('title', 'Renamed');
    store.saveDraft();
    expect(saveCalls).toEqual([{ title: 'Renamed' }]);
    expect(store.list()[0]?.title).toBe('Renamed');
    expect(store.draft()?.title).toBe('Renamed');
    expect(store.dirty()).toBe(false);
    expect(store.notice()).toBe('Saved “Renamed”.');
    expect(store.saving()).toBe(false);
  });

  it('sets the API error message when the save fails', () => {
    saveResult = () => throwError(() => ({ error: { error: { message: 'Nope' } } }));
    store.saveDraft();
    expect(store.error()).toBe('Nope');
    expect(store.saving()).toBe(false);
  });

  it('ignores a second save while one is in flight', () => {
    const pending = new Subject<Item>();
    saveResult = () => pending;
    store.saveDraft();
    store.saveDraft();
    expect(saveCalls).toHaveLength(1);
    expect(store.saving()).toBe(true);
    pending.next({ id: 'a', title: 'Renamed' });
    pending.complete();
    expect(store.saving()).toBe(false);
  });
});

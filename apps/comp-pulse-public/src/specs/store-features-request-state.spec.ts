// Spec for libs/store-features/with-request-state.ts. Lives here because the libs have no test target.
import { TestBed } from '@angular/core/testing';
import { signalStore } from '@ngrx/signals';
import { withRequestState } from '@comp-pulse/store-features';

const RequestStore = signalStore({ providedIn: 'root' }, withRequestState());

describe('withRequestState', () => {
  it('starts idle without an error', () => {
    const store = TestBed.inject(RequestStore);
    expect([store.busy(), store.error()]).toEqual([false, null]);
  });

  it('beginRequest sets busy and clears an earlier error', () => {
    const store = TestBed.inject(RequestStore);
    store.endRequest('Failed');
    store.beginRequest();
    expect([store.busy(), store.error()]).toEqual([true, null]);
  });

  it('endRequest clears busy and keeps the message it was given', () => {
    const store = TestBed.inject(RequestStore);
    store.beginRequest();
    store.endRequest('Failed');
    expect([store.busy(), store.error()]).toEqual([false, 'Failed']);
    store.endRequest();
    expect(store.error()).toBeNull();
  });
});

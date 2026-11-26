import { patchState, signalStoreFeature, withMethods, withState } from '@ngrx/signals';

/** Busy flag and error message for a store that runs one request at a time. */
export function withRequestState() {
  return signalStoreFeature(
    withState<{ busy: boolean; error: string | null }>({ busy: false, error: null }),
    withMethods((store) => ({
      beginRequest(): void {
        patchState(store, { busy: true, error: null });
      },
      endRequest(error: string | null = null): void {
        patchState(store, { busy: false, error });
      },
    })),
  );
}

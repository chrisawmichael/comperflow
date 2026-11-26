import { patchState, signalStoreFeature, withMethods, withState } from '@ngrx/signals';

/** Error and notice banners shared by the stores that save or delete listings. */
export function withMessages() {
  return signalStoreFeature(
    withState<{ error: string | null; notice: string | null }>({ error: null, notice: null }),
    withMethods((store) => ({
      dismissError(): void {
        patchState(store, { error: null });
      },
      dismissNotice(): void {
        patchState(store, { notice: null });
      },
    })),
  );
}

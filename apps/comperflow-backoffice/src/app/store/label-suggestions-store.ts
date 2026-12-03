import type { LabelSuggestionCount } from '@comperflow/shared-models';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
/** Label names the model suggested on Other listings, with how many listings suggested each. */
export const LabelSuggestionsStore = signalStore(
  { providedIn: 'root' },
  withState<{ items: readonly LabelSuggestionCount[] }>({ items: [] }),
  withMethods((store) => ({
    set(items: readonly LabelSuggestionCount[]): void {
      patchState(store, { items });
    },
  })),
);
export type LabelSuggestionsStore = InstanceType<typeof LabelSuggestionsStore>;

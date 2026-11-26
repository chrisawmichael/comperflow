import { Signal, computed } from '@angular/core';
import { patchState, signalStoreFeature, type, withComputed, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, Observable, catchError, concatMap, pipe, tap } from 'rxjs';
import { apiErrorMessage } from './api-error';

export interface DraftItem {
  readonly id: string;
  readonly title: string;
}

export interface DraftEditingConfig<TItem extends DraftItem, TDraft> {
  /** The list the drafts are made from. */
  items: Signal<readonly TItem[]>;
  /** Writes a saved item back into the list. */
  applySaved(saved: TItem): void;
  /** The draft a screen starts from for an item. */
  toDraft(item: TItem): TDraft;
  /** An error message that blocks the save, or null when the draft may be saved. */
  validate(item: TItem, draft: TDraft): string | null;
  /** The save request; emits the saved item. */
  save(item: TItem, draft: TDraft): Observable<TItem>;
}

/**
 * Select an item, edit a draft of it and save it. The host store needs the
 * `error`/`notice` state from withMessages. Pass the host's own members in
 * through withFeature(), which also gives the config an injection context:
 * `withFeature(({ items, ... }) => withDraftEditing({ items, ... }))`.
 */
export function withDraftEditing<TItem extends DraftItem, TDraft>(config: DraftEditingConfig<TItem, TDraft>) {
  return signalStoreFeature(
    {
      state: type<{ error: string | null; notice: string | null }>(),
    },
    withState<{ selectedId: string | null; draft: TDraft | null; saving: boolean }>({
      selectedId: null,
      draft: null,
      saving: false,
    }),
    withComputed(({ selectedId, draft }) => {
      const { items, toDraft } = config;
      const selected = computed(() => items().find((item) => item.id === selectedId()) ?? null);
      const dirty = computed(() => {
        const item = selected();
        const current = draft();
        return !!item && !!current && JSON.stringify(toDraft(item)) !== JSON.stringify(current);
      });
      return { selected, dirty };
    }),
    withMethods((store) => {
      const { items, toDraft, validate, save, applySaved } = config;
      const runSave = rxMethod<{ item: TItem; draft: TDraft }>(
        pipe(
          concatMap(({ item, draft }) =>
            save(item, draft).pipe(
              tap((saved) => {
                applySaved(saved);
                patchState(store, { saving: false, draft: toDraft(saved), notice: `Saved “${saved.title}”.` });
              }),
              catchError((error: unknown) => {
                patchState(store, { saving: false, error: apiErrorMessage(error) });
                return EMPTY;
              }),
            ),
          ),
        ),
      );
      return {
        /** Selects an item and starts a fresh draft. Does nothing for an unknown id. */
        openDraft(id: string): void {
          const item = items().find((candidate) => candidate.id === id);
          if (!item) {
            return;
          }
          patchState(store, { selectedId: id, draft: toDraft(item), error: null });
        },
        closeDraft(): void {
          patchState(store, { selectedId: null, draft: null });
        },
        updateDraft<K extends keyof TDraft>(field: K, value: TDraft[K]): void {
          const current = store.draft();
          if (current) {
            patchState(store, { draft: { ...current, [field]: value } });
          }
        },
        resetDraft(): void {
          const item = store.selected();
          if (item) {
            patchState(store, { draft: toDraft(item) });
          }
        },
        saveDraft(): void {
          const item = store.selected();
          const draft = store.draft();
          if (!item || !draft || store.saving()) {
            return;
          }
          const issue = validate(item, draft);
          if (issue) {
            patchState(store, { error: issue });
            return;
          }
          patchState(store, { saving: true, error: null, notice: null });
          runSave({ item, draft });
        },
      };
    }),
  );
}

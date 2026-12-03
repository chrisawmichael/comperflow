import { Signal, computed, inject } from '@angular/core';
import type { Competition, DeleteCompetitionResponse } from '@comperflow/shared-models';
import { apiErrorMessage } from '@comperflow/store-features';
import { patchState, signalStoreFeature, type, withComputed, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, catchError, pipe, switchMap, tap } from 'rxjs';
import { BackofficeApiService } from '../../services/backoffice-api.service';
/**
 * Permanent delete of the selected listing, in any status. The delete only runs
 * after requestDelete(); the confirmation belongs to one listing, so selecting
 * another listing (or closing the draft) cancels it. `removed` runs after a
 * successful delete with the listing to open next.
 */
export function withCompetitionDelete(config: {
  selected: Signal<Competition | null>;
  neighbourOf(competitionId: string): string | null;
  removed(response: DeleteCompetitionResponse, next: string | null): void;
}) {
  return signalStoreFeature(
    { state: type<{ error: string | null; notice: string | null }>() },
    withState<{ confirmingDeleteId: string | null; deleting: boolean }>({ confirmingDeleteId: null, deleting: false }),
    withComputed(({ confirmingDeleteId }) => ({
      confirmingDelete: computed(() => {
        const id = confirmingDeleteId();
        return id !== null && id === config.selected()?.id;
      }),
    })),
    withMethods((store) => {
      const api = inject(BackofficeApiService);
      const deleteListing = rxMethod<{ competition: Competition; next: string | null }>(
        pipe(
          switchMap(({ competition, next }) =>
            api.deleteCompetition({ competitionId: competition.id }).pipe(
              tap((response) => {
                patchState(store, {
                  deleting: false,
                  confirmingDeleteId: null,
                  notice: `Deleted “${response.title}”.`,
                });
                config.removed(response, next);
              }),
              catchError((error: unknown) => {
                patchState(store, { deleting: false, confirmingDeleteId: null, error: apiErrorMessage(error) });
                return EMPTY;
              }),
            ),
          ),
        ),
      );
      return {
        requestDelete(): void {
          const competition = config.selected();
          if (competition && !store.deleting()) {
            patchState(store, { confirmingDeleteId: competition.id });
          }
        },
        cancelDelete(): void {
          if (!store.deleting()) {
            patchState(store, { confirmingDeleteId: null });
          }
        },
        /** Permanently deletes the selected listing. Does nothing unless requestDelete() came first. */
        confirmDelete(): void {
          const competition = config.selected();
          if (!competition || !store.confirmingDelete() || store.deleting()) {
            return;
          }
          patchState(store, { deleting: true, error: null, notice: null });
          deleteListing({ competition, next: config.neighbourOf(competition.id) });
        },
      };
    }),
  );
}

import { Signal, inject } from '@angular/core';
import type { Competition } from '@comp-pulse/shared-models';
import { withDraftEditing } from '@comp-pulse/store-features';
import { patchState, signalStoreFeature, type, withFeature } from '@ngrx/signals';
import { updateEntity, type EntityState } from '@ngrx/signals/entities';
import { map } from 'rxjs';
import { draftFromCompetition, overridesFromDraft, type ReviewDraft } from '../../models/review';
import { BackofficeApiService } from '../../services/backoffice-api.service';

/**
 * Draft editing for a store of Competition entities: opens a draft from an
 * entity, saves it through the review API and writes the saved listing back.
 * `validate` returns the message that blocks a save, or null.
 */
export function withCompetitionDraftEditing(config: {
  validate(item: Competition, draft: ReviewDraft): string | null;
}) {
  return signalStoreFeature(
    {
      state: type<EntityState<Competition> & { error: string | null; notice: string | null }>(),
      props: type<{ entities: Signal<Competition[]> }>(),
    },
    withFeature((store) => {
      const api = inject(BackofficeApiService);
      return withDraftEditing<Competition, ReviewDraft>({
        items: store.entities,
        applySaved: (saved) => patchState(store, updateEntity({ id: saved.id, changes: saved })),
        toDraft: draftFromCompetition,
        validate: config.validate,
        save: (item, draft) =>
          api
            .review({ competitionId: item.id, action: 'save', overrides: overridesFromDraft(draft) })
            .pipe(map((response) => response.competition)),
      });
    }),
  );
}

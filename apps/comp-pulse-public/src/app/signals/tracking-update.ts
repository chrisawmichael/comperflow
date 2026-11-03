import type { Competition, TrackingState } from '@comp-pulse/shared-models';

/**
 * Returns a new array with exactly one competition's tracking state replaced.
 * Keeping this pure makes optimistic updates and their rollbacks trivially testable.
 */
export function withTrackingState(
  items: readonly Competition[],
  competitionId: string,
  state: TrackingState,
): readonly Competition[] {
  let changed = false;
  const next = items.map((competition) => {
    if (competition.id !== competitionId || competition.trackingState === state) {
      return competition;
    }
    changed = true;
    return { ...competition, trackingState: state };
  });
  return changed ? next : items;
}

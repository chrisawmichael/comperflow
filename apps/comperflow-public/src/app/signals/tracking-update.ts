import type { Competition } from '@comperflow/shared-models';

/**
 * Returns a new array where the row with the same id as `updated` is replaced by it, or
 * dropped when `keep` is false (it no longer matches the tracking tab). A row that is not
 * in the list (the filters moved on while the change was in flight) is never added.
 * Keeping this pure makes the update trivially testable.
 */
export function withReplacedCompetition(
  items: readonly Competition[],
  updated: Competition,
  keep = true,
): readonly Competition[] {
  if (!items.some((competition) => competition.id === updated.id)) {
    return items;
  }
  return keep
    ? items.map((competition) => (competition.id === updated.id ? updated : competition))
    : items.filter((competition) => competition.id !== updated.id);
}

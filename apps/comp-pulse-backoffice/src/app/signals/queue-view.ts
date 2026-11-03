import type { Competition } from '@comp-pulse/shared-models';

/** Instant, client-side narrowing of the already-loaded queue. */
export function filterQueue(items: readonly Competition[], term: string): readonly Competition[] {
  const search = term.trim().toLowerCase();
  if (!search) {
    return items;
  }
  return items.filter((item) =>
    [item.title, item.description, ...item.labels.map((label) => `${label.name} ${label.slug}`)]
      .join(' ')
      .toLowerCase()
      .includes(search),
  );
}

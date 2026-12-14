import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

export interface PageMeta {
  readonly title: string;
  readonly description: string;
}

export const SITE_NAME = 'ComperFlow';
export const DEFAULT_META: PageMeta = {
  title: `${SITE_NAME} — UK competition directory`,
  description:
    'A fast, accurate directory of free-to-enter UK competitions, with tri-state tracking that lets you reset any listing back to unmarked.',
};

/**
 * Single place that writes <title> and <meta name="description">. The app has no router yet,
 * so the shell calls this when the visible listing changes; a future router can call it from
 * route data the same way.
 */
@Injectable({ providedIn: 'root' })
export class PageMetaService {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);

  set(page: PageMeta): void {
    this.title.setTitle(page.title);
    this.meta.updateTag({ name: 'description', content: page.description });
  }
}

/** Title and description for one competition's page. */
export function competitionMeta(title: string): PageMeta {
  return {
    title: `${title} — ${SITE_NAME}`,
    description: `${title} on ComperFlow: closing date, prize, how to enter and the community's comments.`,
  };
}

/** Title and description for the directory, narrowed by the prize types the user included. */
export function directoryMeta(includedPrizeTypes: readonly string[]): PageMeta {
  if (includedPrizeTypes.length === 0) {
    return DEFAULT_META;
  }
  const names = includedPrizeTypes.join(', ');
  return {
    title: `${names} competitions — ${SITE_NAME}`,
    description: `Free-to-enter UK ${names.toLowerCase()} competitions, checked before publication and trackable in one click.`,
  };
}

/** Title and description for the privacy policy. */
export function privacyMeta(): PageMeta {
  return {
    title: `Privacy policy — ${SITE_NAME}`,
    description: 'What personal data ComperFlow collects, why, how long it is kept and how to export or delete it.',
  };
}

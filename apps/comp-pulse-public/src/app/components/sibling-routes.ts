import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { entryLinkTarget, isMailtoLink, type CompetitionSibling } from '@comp-pulse/shared-models';

/**
 * "Also on Instagram · Facebook": the same prize listed under other entry routes. Each route
 * is its own listing with its own tracking; the links go straight to that route's entry page.
 */
@Component({
  selector: 'cp-sibling-routes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (routes().length > 0) {
      <p class="siblings" data-testid="sibling-routes">
        <span class="siblings__lead">Also on</span>
        @for (route of routes(); track route.id; let last = $last) {
          <a
            [href]="route.url"
            [attr.target]="linkTarget(route.url)"
            rel="noopener noreferrer nofollow"
            [title]="route.title"
            [attr.data-testid]="'sibling-' + route.id"
            >{{ route.name }}</a
          >
          @if (!last) {
            <span class="siblings__sep" aria-hidden="true">·</span>
          }
        }
      </p>
    }
  `,
  styleUrl: './sibling-routes.css',
})
export class SiblingRoutes {
  protected readonly linkTarget = entryLinkTarget;
  readonly siblings = input<readonly CompetitionSibling[] | undefined>([]);
  protected readonly routes = computed(() =>
    (this.siblings() ?? []).map((sibling) => ({ ...sibling, name: routeName(sibling) })),
  );
}

/** The route's type name, or the entry page's host when the type is unknown. */
export function routeName(sibling: Pick<CompetitionSibling, 'competitionTypeName' | 'url'>): string {
  if (sibling.competitionTypeName) {
    return sibling.competitionTypeName;
  }
  if (isMailtoLink(sibling.url)) {
    return 'Email';
  }
  try {
    return new URL(sibling.url).hostname.replace(/^www\./, '');
  } catch {
    return 'another route';
  }
}

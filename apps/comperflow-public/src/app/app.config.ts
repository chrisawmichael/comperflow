import { type ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import {
  type ActivatedRouteSnapshot,
  provideRouter,
  withInMemoryScrolling,
  withViewTransitions,
} from '@angular/router';
import { provideAuth } from '@comperflow/auth';
import { provideNetworkActivity } from '@comperflow/loading';
import { routes } from './app.routes';
import { routeTransitionStarted } from './results-cross-fade';

/** Whether the screen being entered asked to arrive from the left (`data.viewTransition: 'back'`). */
function arrivesFromLeft(snapshot: ActivatedRouteSnapshot | null): boolean {
  for (let node = snapshot; node; node = node.firstChild) {
    if (node.data['viewTransition'] === 'back') {
      return true;
    }
  }
  return false;
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withInMemoryScrolling({ anchorScrolling: 'enabled' }),
      withViewTransitions({
        onViewTransitionCreated: ({ transition, to }) => {
          // A screen that mounts during the slide must not replace it with a results cross-fade.
          routeTransitionStarted(transition);
          // The slides are decorative: swap the screens at once when less motion is asked for.
          if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            transition.skipTransition();
            return;
          }
          // styles.css reads this to pick the direction: a competition slides in from the
          // right, the directory slides back in from the left.
          document.documentElement.dataset['viewTransition'] = arrivesFromLeft(to) ? 'back' : 'forward';
        },
      }),
    ),
    provideAuth(),
    provideNetworkActivity(),
  ],
};

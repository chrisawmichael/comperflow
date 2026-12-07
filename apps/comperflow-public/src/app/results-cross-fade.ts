import { type Injector, afterNextRender } from '@angular/core';

type StartViewTransition = (callback: () => Promise<void>) => {
  readonly finished: Promise<void>;
};

/**
 * Set while the router's own screen transition runs. Starting a second transition then would skip
 * the slide (the browser drops the running one), which is exactly what happens when a screen
 * mounts and its data lands a few frames later.
 */
let routeTransitionRunning = false;

/** Marks a router transition as running until it finishes, so results do not cut it short. */
export function routeTransitionStarted(transition: { readonly finished: Promise<void> }): void {
  routeTransitionRunning = true;
  const done = (): void => {
    routeTransitionRunning = false;
  };
  transition.finished.then(done).catch(done);
}

/**
 * Cross-fades the directory's results when they are replaced: switching between the table and the
 * tiles, or a filter change bringing back other listings. The old results fade out while the new
 * ones fade in and lift into place (styled in styles.css under `[data-view-transition='swap']`).
 * Without the View Transitions API, or when the visitor asked for less motion, the swap is instant.
 *
 * `update` must change the state synchronously; it runs inside the transition, and the callback
 * resolves once Angular has rendered the result, so the browser captures the new view.
 */
export function crossFadeResults(update: () => void, injector: Injector): void {
  const start = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition?.bind(
    document,
  );
  if (!start || routeTransitionRunning || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update();
    return;
  }
  const root = document.documentElement;
  // Read before the transition starts, so the shared results box is named in both snapshots.
  root.dataset['viewTransition'] = 'swap';
  const transition = start(() => {
    update();
    return new Promise<void>((resolve) => afterNextRender({ read: () => setTimeout(resolve) }, { injector }));
  });
  transition.finished
    .then(() => {
      // Back to no marker, so a later route transition is never left with the results name in place.
      if (root.dataset['viewTransition'] === 'swap') {
        delete root.dataset['viewTransition'];
      }
    })
    .catch(() => undefined);
}

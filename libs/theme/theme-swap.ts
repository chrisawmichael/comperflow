import { type Injector, afterNextRender } from '@angular/core';

type StartViewTransition = (callback: () => Promise<void>) => {
  readonly finished: Promise<void>;
};

/** Where the wipe opens from: the middle of the toggle button that was clicked, in viewport pixels. */
export interface WipeOrigin {
  readonly x: number;
  readonly y: number;
}

/**
 * Applies a theme change as a circular wipe: the new theme spreads from `origin` until its circle
 * covers the page (styled in the apps' styles.css under `[data-theme-wipe]`). Without an origin,
 * without the View Transitions API, or when the visitor asked for less motion, the change is
 * instant. An OS-driven theme change never comes through here, so it stays instant too.
 */
export function startThemeWipe(apply: () => void, origin: WipeOrigin | undefined, injector: Injector): void {
  const start = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition?.bind(
    document,
  );
  if (!origin || !start || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply();
    return;
  }
  const root = document.documentElement;
  const x = Math.round(origin.x);
  const y = Math.round(origin.y);
  // Out to the farthest corner, so the circle covers the viewport whatever its size.
  const radius = Math.round(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)));
  root.style.setProperty('--theme-wipe-x', `${x}px`);
  root.style.setProperty('--theme-wipe-y', `${y}px`);
  root.style.setProperty('--theme-wipe-radius', `${radius}px`);
  root.dataset['themeWipe'] = '';
  const transition = start(() => {
    apply();
    // Resolve once Angular has drawn the toggle in its new state, so the wipe ends on the real page.
    return new Promise<void>((resolve) => afterNextRender({ read: () => setTimeout(resolve) }, { injector }));
  });
  transition.finished
    .then(() => {
      delete root.dataset['themeWipe'];
    })
    .catch(() => undefined);
}

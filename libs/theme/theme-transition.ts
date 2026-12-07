import { type Injector, afterNextRender } from '@angular/core';

type StartViewTransition = (callback: () => Promise<void>) => {
  readonly finished: Promise<void>;
};

/**
 * Applies a theme change as a soft cross-fade: the old theme fades out as the new one fades in
 * (styled in the apps' styles.css under `[data-theme-fade]`). Without the View Transitions API, or
 * when the visitor asked for less motion, the change is instant. An OS-driven change never comes
 * through here, so it stays instant too.
 */
export function startThemeChange(apply: () => void, injector: Injector): void {
  const start = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition?.bind(
    document,
  );
  if (!start || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply();
    return;
  }
  const root = document.documentElement;
  // Read before the transition starts, so the fade is used instead of the screen-slide rules.
  root.dataset['themeFade'] = '';
  const transition = start(() => {
    apply();
    // Resolve once Angular has drawn the toggle in its new state, so the fade ends on the real page.
    return new Promise<void>((resolve) => afterNextRender({ read: () => setTimeout(resolve) }, { injector }));
  });
  transition.finished
    .then(() => {
      delete root.dataset['themeFade'];
    })
    .catch(() => undefined);
}

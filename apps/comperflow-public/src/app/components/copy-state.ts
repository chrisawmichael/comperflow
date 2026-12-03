import { DestroyRef, inject, signal, type Signal } from '@angular/core';
const COPIED_MS = 1500;
/** Clipboard copy with a short-lived `copied` flag, for use in a component's field initialiser. */
export function createCopyState(): { copied: Signal<boolean>; copy(value: string): Promise<void> } {
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  inject(DestroyRef).onDestroy(clearTimer);
  return {
    copied: copied.asReadonly(),
    async copy(value: string): Promise<void> {
      try {
        await navigator.clipboard.writeText(value);
      } catch {
        // Clipboard needs a secure context and permission; without it the text stays selectable.
        return;
      }
      copied.set(true);
      clearTimer();
      timer = setTimeout(() => copied.set(false), COPIED_MS);
    },
  };
}

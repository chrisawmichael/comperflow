import { Injectable, Injector, inject, signal } from '@angular/core';
import { startThemeWipe, type WipeOrigin } from './theme-swap';

export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_STORAGE_KEY = 'cf-theme';

export const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function isPreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

function readStored(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Holds the user's theme choice. `system` follows the OS; `light` and `dark`
 * force a theme by setting `data-theme` on <html>, which the stylesheet's
 * `color-scheme` rules and light-dark() tokens respond to. The choice is stored
 * in localStorage under `cf-theme`, and index.html applies it before first paint.
 *
 * The write is synchronous so a theme change can be applied inside a view transition.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly preference = signal<ThemePreference>(readStored());
  private readonly injector = inject(Injector);

  constructor() {
    this.apply(this.preference());
  }

  /** `origin` is the toggle button's middle: the new theme wipes out from it. */
  set(preference: ThemePreference, origin?: WipeOrigin): void {
    if (preference === this.preference()) {
      return;
    }
    startThemeWipe(() => this.apply(preference), origin, this.injector);
  }

  private apply(preference: ThemePreference): void {
    this.preference.set(preference);
    const root = document.documentElement;
    if (preference === 'system') {
      delete root.dataset['theme'];
    } else {
      root.dataset['theme'] = preference;
    }
    try {
      if (preference === 'system') {
        localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        localStorage.setItem(THEME_STORAGE_KEY, preference);
      }
    } catch {
      // Storage can be blocked; the choice then lasts for this session only.
    }
  }
}

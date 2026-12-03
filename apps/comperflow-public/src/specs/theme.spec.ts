// Spec for libs/theme. Lives here because the libs have no test target; the backoffice copy was removed.
import { TestBed } from '@angular/core/testing';
import { THEME_STORAGE_KEY, ThemeService } from '@comperflow/theme';

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
});

describe('ThemeService', () => {
  it('defaults to the system theme and sets no data-theme', () => {
    const theme = TestBed.inject(ThemeService);
    TestBed.tick();
    expect(theme.preference()).toBe('system');
    expect(document.documentElement.dataset['theme']).toBeUndefined();
  });

  it('applies and stores an explicit choice, and clears it for system', () => {
    const theme = TestBed.inject(ThemeService);
    theme.set('light');
    TestBed.tick();
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    theme.set('dark');
    TestBed.tick();
    expect(document.documentElement.dataset['theme']).toBe('dark');

    theme.set('system');
    TestBed.tick();
    expect(document.documentElement.dataset['theme']).toBeUndefined();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });
});

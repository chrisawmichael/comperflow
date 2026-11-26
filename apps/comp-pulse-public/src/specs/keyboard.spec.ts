import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { vi } from 'vitest';
import { provideRouter } from '@angular/router';
import { AuthService } from '@comp-pulse/auth';
import { DirectoryPage } from '../app/pages/directory-page';
import { isTypingTarget, tableKeyAction } from '../app/keyboard/table-keys';
import { CompetitionApiService } from '../app/services/competition-api.service';
import { DEFAULT_META, directoryMeta } from '../app/services/page-meta.service';
import { CompetitionStore } from '../app/store/competition-store';
import { FakeAuthService, FakeCompetitionApi } from './fixtures';

function key(key: string, init: KeyboardEventInit = {}, target?: HTMLElement): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  if (target) {
    Object.defineProperty(event, 'target', { value: target });
  }
  return event;
}

describe('tableKeyAction', () => {
  it('maps the shortcut keys', () => {
    expect(tableKeyAction(key('j'), false)).toEqual({ kind: 'move', step: 1 });
    expect(tableKeyAction(key('ArrowUp'), false)).toEqual({ kind: 'move', step: -1 });
    expect(tableKeyAction(key('O'), false)).toEqual({ kind: 'open' });
    expect(tableKeyAction(key('e'), false)).toEqual({ kind: 'track', state: 'entered' });
    expect(tableKeyAction(key('i'), false)).toEqual({ kind: 'track', state: 'ignored' });
    expect(tableKeyAction(key('u'), false)).toEqual({ kind: 'track', state: 'neutral' });
    expect(tableKeyAction(key('x'), false)).toBeNull();
  });
  it('only treats Enter as open when the row itself has focus', () => {
    expect(tableKeyAction(key('Enter'), true)).toEqual({ kind: 'open' });
    expect(tableKeyAction(key('Enter'), false)).toBeNull();
  });
  it('ignores modified presses and anything typed into a field', () => {
    expect(tableKeyAction(key('j', { ctrlKey: true }), false)).toBeNull();
    expect(tableKeyAction(key('e', { metaKey: true }), false)).toBeNull();
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(textarea)).toBe(true);
    expect(tableKeyAction(key('e', {}, input), false)).toBeNull();
  });
});

describe('Table keyboard navigation', () => {
  let api: FakeCompetitionApi;
  let fixture: ComponentFixture<DirectoryPage>;
  beforeEach(async () => {
    localStorage.clear();
    api = new FakeCompetitionApi();
    await TestBed.configureTestingModule({
      imports: [DirectoryPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: new FakeAuthService() },
        { provide: CompetitionApiService, useValue: api },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(DirectoryPage);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });
  afterEach(() => {
    (fixture.nativeElement as HTMLElement).remove();
  });
  function rows(): HTMLElement[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('[data-testid="competition-row"]'));
  }
  function press(name: string): void {
    (document.activeElement ?? document.body).dispatchEvent(key(name));
    fixture.detectChanges();
  }
  it('moves focus with J / K and sets tracking with E / I / U', () => {
    press('j');
    expect(document.activeElement).toBe(rows()[0]);
    press('j');
    expect(document.activeElement).toBe(rows()[1]);
    press('k');
    expect(document.activeElement).toBe(rows()[0]);
    const store = TestBed.inject(CompetitionStore);
    const id = store.competitions()[0].id;
    press('i');
    expect(api.trackingCalls.at(-1)).toEqual(expect.objectContaining({ competitionId: id, state: 'ignored' }));
    press('u');
    expect(api.trackingCalls.at(-1)).toEqual(expect.objectContaining({ competitionId: id, state: 'neutral' }));
    press('e');
    expect(store.competitions()[0].trackingState).toBe('entered');
  });
  it('opens the focused row in a new tab without an opener', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    press('j');
    press('Enter');
    const store = TestBed.inject(CompetitionStore);
    expect(open).toHaveBeenCalledWith(store.competitions()[0].url, '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });
  it('does nothing while typing in the search box', () => {
    const search = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[data-testid="search-input"]');
    search?.focus();
    press('j');
    expect(document.activeElement).toBe(search);
  });
});

describe('Page meta', () => {
  it('sets the default title and description, and narrows them to included prize types', async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [DirectoryPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: new FakeAuthService() },
        { provide: CompetitionApiService, useValue: new FakeCompetitionApi() },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DirectoryPage);
    fixture.detectChanges();
    await fixture.whenStable();
    const title = TestBed.inject(Title);
    const meta = TestBed.inject(Meta);
    expect(title.getTitle()).toBe(DEFAULT_META.title);
    expect(meta.getTag('name="description"')?.content).toBe(DEFAULT_META.description);
    TestBed.inject(CompetitionStore).toggleChip('labels', 'cars', 'include');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(title.getTitle()).toBe(directoryMeta(['Cars']).title);
  });
});

import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { App } from '../app/app';
import { CompetitionApiService } from '../app/services/competition-api.service';
import { FakeCompetitionApi } from './fixtures';

let api: FakeCompetitionApi;
let fixture: ComponentFixture<App>;

beforeEach(async () => {
  localStorage.clear();
  api = new FakeCompetitionApi();

  await TestBed.configureTestingModule({
    imports: [App],
    providers: [{ provide: CompetitionApiService, useValue: api }],
  }).compileComponents();

  fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
});

function element<T extends HTMLElement>(selector: string): T {
  const found = (fixture.nativeElement as HTMLElement).querySelector(selector);
  if (!found) {
    throw new Error(`Expected to find ${selector}`);
  }
  return found as T;
}

function count(selector: string): number {
  return (fixture.nativeElement as HTMLElement).querySelectorAll(selector).length;
}

describe('Public app shell', () => {
  it('renders the catalogue and tracking totals', () => {
    expect(api.listCalls).toHaveLength(1);
    expect(element('[data-testid="competition-table"]')).toBeTruthy();
    expect(count('[data-testid="competition-row"]')).toBe(2);
    expect(element('[data-testid="stat-entered"]').textContent?.trim()).toBe('1');
    expect(element('[data-testid="stat-neutral"]').textContent?.trim()).toBe('1');
    expect(element('[data-testid="result-count"]').textContent).toContain('2 of 2 listings');
  });

  it('switches between table and tile layouts', async () => {
    element<HTMLButtonElement>('[data-testid="view-tiles"]').click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(count('[data-testid="competition-table"]')).toBe(0);
    expect(count('[data-testid="competition-tile"]')).toBe(2);
    expect(element('[data-testid="view-tiles"]').getAttribute('aria-pressed')).toBe('true');

    element<HTMLButtonElement>('[data-testid="view-table"]').click();
    fixture.detectChanges();
    expect(count('[data-testid="competition-row"]')).toBe(2);
  });

  it('cycles a listing through entered and ignored from the table', () => {
    element<HTMLButtonElement>('[data-testid="tracking-toggle-car"]').click();
    fixture.detectChanges();

    expect(api.trackingCalls[0]).toMatchObject({ competitionId: 'car', state: 'entered' });
    expect(element('[data-testid="tracking-toggle-car"]').getAttribute('data-state')).toBe('entered');

    element<HTMLButtonElement>('[data-testid="tracking-toggle-car"]').click();
    fixture.detectChanges();
    expect(element('[data-testid="tracking-toggle-car"]').getAttribute('data-state')).toBe('ignored');

    element<HTMLButtonElement>('[data-testid="tracking-toggle-car"]').click();
    fixture.detectChanges();
    expect(element('[data-testid="tracking-toggle-car"]').getAttribute('data-state')).toBe('neutral');
    expect(api.trackingCalls.map((call) => call.state)).toEqual(['entered', 'ignored', 'neutral']);
  });

  it('filters instantly from the search box and clears back to the full list', () => {
    const search = element<HTMLInputElement>('[data-testid="search-input"]');
    search.value = 'coffee';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(count('[data-testid="competition-row"]')).toBe(1);
    expect(element('[data-testid="result-count"]').textContent).toContain('1 of 2 listings');

    search.value = 'nothing matches this';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(count('[data-testid="competition-row"]')).toBe(0);
    expect(element('[data-testid="empty-state"]')).toBeTruthy();

    element<HTMLButtonElement>('[data-testid="empty-clear"]').click();
    fixture.detectChanges();
    expect(count('[data-testid="competition-row"]')).toBe(2);
  });

  it('filters by tracking state from the tab strip', () => {
    element<HTMLButtonElement>('[data-testid="filter-entered"]').click();
    fixture.detectChanges();

    expect(count('[data-testid="competition-row"]')).toBe(1);
    expect(element('[data-testid="tracking-toggle-coffee"]').getAttribute('data-state')).toBe('entered');
  });

  it('surfaces a failed tracking save and restores the previous state', () => {
    api.failTracking = true;

    element<HTMLButtonElement>('[data-testid="tracking-toggle-car"]').click();
    fixture.detectChanges();

    expect(element('[data-testid="error-banner"]').textContent).toContain('previous state has been restored');
    expect(element('[data-testid="tracking-toggle-car"]').getAttribute('data-state')).toBe('neutral');
  });

  it('refreshes the catalogue on demand', () => {
    element<HTMLButtonElement>('[data-testid="refresh"]').click();
    fixture.detectChanges();

    expect(api.listCalls).toHaveLength(2);
  });
});

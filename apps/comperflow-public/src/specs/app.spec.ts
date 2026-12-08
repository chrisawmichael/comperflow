import { vi } from 'vitest';
import { Subject } from 'rxjs';
import type { Competition } from '@comperflow/shared-models';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthStore } from '@comperflow/auth';
import { DirectoryPage } from '../app/pages/directory-page';
import { CompetitionApiService } from '../app/services/competition-api.service';
import { CompetitionStore } from '../app/store/competition-store';
import { FakeAuthStore, FakeCompetitionApi } from './fixtures';

let api: FakeCompetitionApi;
let auth: FakeAuthStore;
let fixture: ComponentFixture<DirectoryPage>;

beforeEach(async () => {
  localStorage.clear();
  api = new FakeCompetitionApi();
  auth = new FakeAuthStore();

  await TestBed.configureTestingModule({
    imports: [DirectoryPage],
    providers: [
      provideRouter([]),
      { provide: CompetitionApiService, useValue: api },
      { provide: AuthStore, useValue: auth },
    ],
  }).compileComponents();

  fixture = TestBed.createComponent(DirectoryPage);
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

/** Runs the request a filter change starts and renders its result. */
function flush(): void {
  TestBed.tick();
  fixture.detectChanges();
}

/** Clicks a control that waits out the filter debounce, then renders the result. */
function clickAndSettle(selector: string): void {
  vi.useFakeTimers();
  try {
    element<HTMLButtonElement>(selector).click();
    TestBed.tick();
    vi.advanceTimersByTime(400);
  } finally {
    vi.useRealTimers();
  }
  fixture.detectChanges();
}

describe('Public app shell', () => {
  it('opens the account menu from the avatar and signs out', async () => {
    expect(count('[data-testid="account-panel"]')).toBe(0);
    element<HTMLButtonElement>('[data-testid="account-menu-button"]').click();
    fixture.detectChanges();
    expect(element('[data-testid="account-email"]').textContent).toContain('user@example.com');
    element<HTMLButtonElement>('[data-testid="sign-out"]').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(auth.signOut).toHaveBeenCalled();
    expect(count('[data-testid="sign-in"]')).toBe(1);
  });

  it('shows the Google picture when there is one, else the initial', () => {
    expect(element('[data-testid="account-initial"]').textContent).toContain('u');
    expect(count('[data-testid="account-avatar"]')).toBe(0);
    auth.avatarUrl.set('https://lh3.googleusercontent.com/a/photo');
    fixture.detectChanges();
    expect(element<HTMLImageElement>('[data-testid="account-avatar"]').src).toContain('googleusercontent.com');
  });
  it('closes the account menu on an outside click', () => {
    element<HTMLButtonElement>('[data-testid="account-menu-button"]').click();
    fixture.detectChanges();
    expect(count('[data-testid="account-panel"]')).toBe(1);
    document.body.click();
    fixture.detectChanges();
    expect(count('[data-testid="account-panel"]')).toBe(0);
  });
  it('renders the catalogue and tracking totals', () => {
    expect(api.listCalls).toHaveLength(1);
    expect(element('[data-testid="competition-table"]')).toBeTruthy();
    expect(count('[data-testid="competition-row"]')).toBe(2);
    expect(element('[data-testid="stat-entered"]').textContent?.trim()).toBe('1');
    expect(element('[data-testid="stat-neutral"]').textContent?.trim()).toBe('1');
    expect(element('[data-testid="stat-entered-value"]').textContent?.trim()).toBe('£480');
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

  it('disables a listing\'s control until the server replies, so a double click sends once', () => {
    const reply = new Subject<Competition>();
    api.setTracking = (request) => {
      api.trackingCalls.push(request);
      return reply.asObservable();
    };
    const toggle = () => element<HTMLButtonElement>('[data-testid="tracking-toggle-car"]');
    toggle().click();
    fixture.detectChanges();
    expect(toggle().disabled).toBe(true);
    expect(toggle().getAttribute('data-state')).toBe('neutral');
    toggle().click();
    expect(api.trackingCalls).toHaveLength(1);
    reply.next({ ...api.response.items[1], trackingState: 'entered' });
    fixture.detectChanges();
    expect(toggle().disabled).toBe(false);
    expect(toggle().getAttribute('data-state')).toBe('entered');
  });
  it('sends an anonymous visitor to the login page instead of tracking', () => {
    auth.signedOut();
    fixture.detectChanges();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    element<HTMLButtonElement>('[data-testid="tracking-toggle-car"]').click();
    fixture.detectChanges();
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/' } });
    expect(api.trackingCalls).toHaveLength(0);
  });

  it('waits for the search to be flushed, then shows the matching page', () => {
    const search = element<HTMLInputElement>('[data-testid="search-input"]');
    search.value = 'coffee';
    search.dispatchEvent(new Event('input'));
    flush();

    // Typing changes the box at once but does not hit the API yet.
    expect(api.listCalls).toHaveLength(1);

    search.dispatchEvent(new Event('blur'));
    flush();

    expect(api.listCalls.at(-1)?.search).toBe('coffee');
    expect(count('[data-testid="competition-row"]')).toBe(1);
    expect(element('[data-testid="result-count"]').textContent).toContain('1 of 1 listings');

    search.value = 'nothing matches this';
    search.dispatchEvent(new Event('input'));
    search.dispatchEvent(new Event('blur'));
    flush();

    expect(count('[data-testid="competition-row"]')).toBe(0);
    expect(element('[data-testid="empty-state"]')).toBeTruthy();

    clickAndSettle('[data-testid="empty-clear"]');
    expect(count('[data-testid="competition-row"]')).toBe(2);
  });

  it('asks the API for the tracking tab and shows its rows', () => {
    clickAndSettle('[data-testid="filter-entered"]');

    expect(api.listCalls.at(-1)?.trackingState).toBe('entered');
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
describe('Quiz question and answer', () => {
  it('shows them in the table and the tiles, and nothing when there are none', async () => {
    expect(count('[data-testid="entry-question"]')).toBe(0);
    const [coffee, car] = api.response.items;
    api.response = {
      ...api.response,
      items: [coffee, {
          ...car,
          entryQuestions: [
            { question: 'Tie-breaker', answer: null, kind: 'tiebreaker' },
            { question: 'Which colour is the car?', answer: 'Blue', kind: 'question' },
            { question: 'Second question', answer: 'Red', kind: 'question' },
          ],
        }],
    };
    TestBed.inject(CompetitionStore).refresh();
    fixture.detectChanges();
    expect(count('[data-testid="entry-question"]')).toBe(3);
    const questions = [...document.querySelectorAll('[data-testid="entry-question-text"]')].map((node) => node.textContent?.trim());
    expect(questions).toEqual(['Tie-breaker', 'Which colour is the car?', 'Second question']);
    const answers = [...document.querySelectorAll('[data-testid="entry-answer-text"]')].map((node) => node.textContent?.trim());
    expect(answers).toEqual(['Blue', 'Red']);
    expect(document.querySelector('[data-testid="entry-question"] dt')?.textContent).toContain('Tie-breaker');
    element<HTMLButtonElement>('[data-testid="view-tiles"]').click();
    fixture.detectChanges();
    expect(count('[data-testid="competition-tile"] [data-testid="entry-question"]')).toBe(3);
  });
  it('shows an answer on its own when the question is unknown', async () => {
    const [coffee] = api.response.items;
    api.response = { ...api.response, items: [{ ...coffee, entryQuestions: [{ question: null, answer: 'Yes', kind: 'question' }] }] };
    TestBed.inject(CompetitionStore).refresh();
    fixture.detectChanges();
    expect(count('[data-testid="entry-question-text"]')).toBe(0);
    expect(element('[data-testid="entry-answer-text"]').textContent).toContain('Yes');
  });
});
describe('Sibling routes, prize summary and answer copy', () => {
  async function show(items: typeof api.response.items): Promise<void> {
    api.response = { ...api.response, items };
    TestBed.inject(CompetitionStore).refresh();
    fixture.detectChanges();
  }
  it('names the other routes of the same prize, using the host when the type is unknown', async () => {
    const [coffee, car] = api.response.items;
    await show([
      {
        ...car,
        siblings: [
          { id: 's1', title: 'Win a Car', url: 'https://instagram.com/p/x', competitionType: 'instagram', competitionTypeName: 'Instagram' },
          { id: 's2', title: 'Win a Car', url: 'https://www.example.com/enter', competitionType: null, competitionTypeName: null },
        ],
      },
      coffee,
    ]);
    expect(count('[data-testid="sibling-routes"]')).toBe(1);
    expect(element('[data-testid="sibling-s1"]').textContent?.trim()).toBe('Instagram');
    expect(element('[data-testid="sibling-s2"]').textContent?.trim()).toBe('example.com');
    expect(element<HTMLAnchorElement>('[data-testid="sibling-s1"]').href).toBe('https://instagram.com/p/x');
  });
  it('shows a dash for an unknown value and the prize description above the description', async () => {
    const [coffee] = api.response.items;
    await show([{ ...coffee, prizeValue: null, prizeDescription: 'A year of coffee' }]);
    expect(element('.cell-prize').textContent?.trim()).toBe('—');
    expect(element('[data-testid="prize-description"]').textContent).toContain('A year of coffee');
    await show([{ ...coffee, prizeValue: 250, prizeDescription: 'A year of coffee' }]);
    expect(element('.cell-prize').textContent?.trim()).toBe('£250');
    await show([{ ...coffee, prizeValue: null, prizeDescription: null }]);
    expect(element('.cell-prize').textContent?.trim()).toBe('—');
    expect(count('[data-testid="prize-description"]')).toBe(0);
  });
  it('copies the answer to the clipboard on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const [coffee] = api.response.items;
    await show([{ ...coffee, entryQuestions: [{ question: 'Pick one', answer: '1 TB', kind: 'question' }] }]);
    element<HTMLButtonElement>('[data-testid="entry-answer-copy"]').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith('1 TB');
    expect(element('[data-testid="entry-answer-copy"]').textContent).toContain('Copied');
  });
});
describe('Three-state filter chips', () => {
  function chip(value: string): HTMLButtonElement {
    return element<HTMLButtonElement>(`[data-testid="labels-chip-${value}"]`);
  }
  function click(value: string): void {
    chip(value).click();
    fixture.detectChanges();
  }
  it('cycles no effect, include, exclude and back, and states each in words', () => {
    expect(chip('cars').dataset['state']).toBe('none');
    expect(chip('cars').getAttribute('aria-label')).toContain('no filter');
    click('cars');
    expect(chip('cars').dataset['state']).toBe('include');
    expect(chip('cars').getAttribute('aria-label')).toContain('showing only these');
    expect(element('[data-testid="chip-summary"]').textContent).toContain('Showing Cars');
    click('cars');
    expect(chip('cars').dataset['state']).toBe('exclude');
    expect(element('[data-testid="chip-summary"]').textContent).toContain('Hiding Cars');
    click('cars');
    expect(chip('cars').dataset['state']).toBe('none');
    expect(count('[data-testid="chip-summary"]')).toBe(0);
  });
  it('right-click hides straight away, and Clear resets every chip', () => {
    chip('tech').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(chip('tech').dataset['state']).toBe('exclude');
    click('cars');
    expect(element('[data-testid="chip-summary"]').textContent?.replace(/\s+/g, ' ')).toContain('Showing Cars & Transport · Hiding Tech');
    element<HTMLButtonElement>('[data-testid="chip-clear"]').click();
    fixture.detectChanges();
    expect(chip('cars').dataset['state']).toBe('none');
    expect(chip('tech').dataset['state']).toBe('none');
  });
  it('shows the tip until it is dismissed, and remembers that', () => {
    expect(count('[data-testid="chip-hint"]')).toBe(1);
    element<HTMLButtonElement>('[data-testid="chip-hint-dismiss"]').click();
    fixture.detectChanges();
    expect(count('[data-testid="chip-hint"]')).toBe(0);
    expect(localStorage.getItem('cf-chip-hint-dismissed')).toBe('true');
  });
});

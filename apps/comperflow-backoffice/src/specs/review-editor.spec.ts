import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { CompetitionChannel } from '@comperflow/shared-models';
import { ReviewEditor } from '../app/components/review-editor';
import { ReviewQueue } from '../app/components/review-queue';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { ReviewStore } from '../app/store/review-store';
import { FakeBackofficeApi, NO_FINDINGS, makeCompetition, makeLabel } from './fixtures';

let api: FakeBackofficeApi;
let store: ReviewStore;

beforeEach(() => {
  api = new FakeBackofficeApi();
  TestBed.configureTestingModule({
    providers: [{ provide: BackofficeApiService, useValue: api }],
  });
  store = TestBed.inject(ReviewStore);
});

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  TestBed.tick();
  fixture.detectChanges();
  await Promise.resolve();
  await Promise.resolve();
  TestBed.tick();
  fixture.detectChanges();
}

async function openEditor(): Promise<{ fixture: ComponentFixture<ReviewEditor>; root: HTMLElement }> {
  store.load();
  const fixture = TestBed.createComponent(ReviewEditor);
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

function byId(root: HTMLElement, id: string): HTMLElement | null {
  return root.querySelector(`[data-testid="${id}"]`);
}

function channel(id: string, overrides: Partial<CompetitionChannel>): CompetitionChannel {
  return {
    id,
    url: `https://example.com/${id}`,
    canonicalUrl: `https://example.com/${id}`,
    source: 'extension',
    discoveredAt: '2026-11-01T09:00:00.000Z',
    mergeTier: null,
    mergeSimilarity: null,
    ...overrides,
  };
}

describe('ReviewEditor', () => {
  it('lists the main fields in the agreed order', async () => {
    const { root } = await openEditor();
    const order = [
      'draft-title',
      'draft-promoter',
      'draft-labels',
      'draft-url',
      'draft-terms-url',
      'draft-competition-type',
      'draft-entry-frequency',
      'draft-end-date',
      'draft-prize',
      'draft-prize-description',
      'draft-description',
      'draft-entry-requirements',
      'more-details',
    ];
    const elements = order.map((id) => byId(root, id));
    elements.forEach((element) => expect(element).not.toBeNull());
    for (let index = 1; index < elements.length; index += 1) {
      const previous = elements[index - 1];
      const current = elements[index];
      const follows = !!previous && !!current && !!(previous.compareDocumentPosition(current) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(follows, `${order[index]} follows ${order[index - 1]}`).toBe(true);
    }
  });

  it('keeps More details collapsed, shows the filled count, and expands on click', async () => {
    api.queueResponse = {
      items: [makeCompetition({ winnersCount: 2, minAge: 18, purchaseRequired: false })],
      total: 1,
    };
    const { fixture, root } = await openEditor();
    const toggle = byId(root, 'more-details-toggle');
    expect(toggle?.textContent?.trim()).toContain('More details (3)');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(byId(root, 'draft-winners')).toBeNull();
    expect(byId(root, 'draft-start-date')).toBeNull();
    expect(byId(root, 'draft-draw-date')).toBeNull();
    toggle?.click();
    fixture.detectChanges();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    for (const id of [
      'draft-start-date',
      'draft-draw-date',
      'draft-winners',
      'draft-min-age',
      'draft-eligibility',
      'draft-purchase-required',
      'draft-account-required',
    ]) {
      expect(byId(root, id), id).not.toBeNull();
    }
    expect((byId(root, 'draft-winners') as HTMLInputElement).value).toBe('2');
    expect((byId(root, 'draft-purchase-required') as HTMLSelectElement).value).toBe('no');
  });

  it('shows the captured entry requirements in the main fields', async () => {
    api.queueResponse = {
      items: [makeCompetition({ entryRequirements: ['Like & save this post', 'Follow @mydorisuk'] })],
      total: 1,
    };
    const { root } = await openEditor();
    const requirements = byId(root, 'draft-entry-requirements') as HTMLTextAreaElement;
    expect(requirements).not.toBeNull();
    expect(requirements.value).toBe('Like & save this post\nFollow @mydorisuk');
    expect(requirements.closest('[data-testid="more-details"]')).toBeNull();
  });

  it('writes edits to the draft and marks it dirty', async () => {
    const { fixture, root } = await openEditor();
    byId(root, 'more-details-toggle')?.click();
    fixture.detectChanges();
    const draw = byId(root, 'draft-draw-date') as HTMLInputElement;
    draw.value = '2030-06-01';
    draw.dispatchEvent(new Event('input'));
    const frequency = byId(root, 'draft-entry-frequency') as HTMLSelectElement;
    frequency.value = 'daily';
    frequency.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(store.draft()?.drawDate).toBe('2030-06-01');
    expect(store.draft()?.entryFrequency).toBe('daily');
    expect(store.dirty()).toBe(true);
  });

  it('links to the terms URL in a new tab only for http and https', async () => {
    api.queueResponse = {
      items: [makeCompetition({ termsUrl: 'https://example.com/terms' })],
      total: 1,
    };
    const { fixture, root } = await openEditor();
    const link = byId(root, 'terms-link') as HTMLAnchorElement | null;
    expect(link?.getAttribute('href')).toBe('https://example.com/terms');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toContain('noopener');
    store.updateDraft('termsUrl', 'javascript:alert(1)');
    fixture.detectChanges();
    expect(byId(root, 'terms-link')).toBeNull();
  });

  it('links to the entry URL in a new tab only for http and https', async () => {
    api.queueResponse = {
      items: [makeCompetition({ url: 'https://example.com/win/#entry-form' })],
      total: 1,
    };
    const { fixture, root } = await openEditor();
    const link = byId(root, 'entry-link') as HTMLAnchorElement | null;
    expect(link?.getAttribute('href')).toBe('https://example.com/win/#entry-form');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toContain('noopener');
    store.updateDraft('url', 'javascript:alert(1)');
    fixture.detectChanges();
    expect(byId(root, 'entry-link')).toBeNull();
  });
  it('names the section Known URLs and tags each URL with its origin', async () => {
    api.channels = [
      channel('a', {}),
      channel('b', { mergeTier: 2 }),
      channel('c', { mergeTier: 3, mergeSimilarity: 0.91 }),
    ];
    const { fixture, root } = await openEditor();
    expect(root.querySelector('.channels h3')?.textContent?.trim()).toBe('Known URLs');
    expect(root.textContent).not.toContain('Merged entry routes');
    const tags = Array.from(root.querySelectorAll('[data-testid="channel-origin"]')).map((node) => node.textContent?.trim());
    expect(tags).toEqual(['Original', 'Merged · same promoter, closing date and similar title', 'Merged · similar title (91%)']);
    expect(fixture.nativeElement.textContent).toContain('Known URLs');
  });

  it('disables Save while a typed value is invalid', async () => {
    const { fixture, root } = await openEditor();
    store.updateDraft('drawDate', 'soon');
    fixture.detectChanges();
    expect((byId(root, 'action-save') as HTMLButtonElement).disabled).toBe(true);
    expect(byId(root, 'publish-issue')?.textContent).toMatch(/draw date/i);
  });
});

describe('TermsReader in the editor', () => {
  function click(root: HTMLElement, id: string): void {
    (byId(root, id) as HTMLButtonElement).click();
  }

  async function readWithFindings(): Promise<{ fixture: ComponentFixture<ReviewEditor>; root: HTMLElement }> {
    api.queueResponse = {
      items: [
        makeCompetition({ endDate: null, termsUrl: 'https://example.com/terms' }),
        makeCompetition({ id: 'pending-2', title: 'Second' }),
      ],
      total: 2,
    };
    api.termsResponse = {
      source: 'url',
      findings: { ...NO_FINDINGS, endDate: '2030-06-30', drawDate: '2030-07-05', minAge: 18 },
    };
    const opened = await openEditor();
    click(opened.root, 'terms-read');
    await settle(opened.fixture);
    return opened;
  }

  it('disables Read T&Cs until there is a terms URL', async () => {
    const { root } = await openEditor();
    expect((byId(root, 'terms-read') as HTMLButtonElement).disabled).toBe(true);
  });

  it('lists suggestions without changing the draft or saving', async () => {
    const { root } = await readWithFindings();
    expect(api.termsCalls).toEqual([{ competitionId: 'pending-1', termsUrl: 'https://example.com/terms' }]);
    const fields = Array.from(root.querySelectorAll('[data-testid="terms-row"]')).map((row) => row.getAttribute('data-field'));
    expect(fields).toEqual(['endDate', 'drawDate', 'minAge']);
    expect(store.draft()?.endDate).toBe('');
    expect(store.dirty()).toBe(false);
    expect(api.reviewCalls).toHaveLength(0);
  });

  it('accepts one field, which only edits the draft, and saves it through the review overrides', async () => {
    const { fixture, root } = await readWithFindings();
    click(root, 'terms-accept');
    fixture.detectChanges();
    expect(store.draft()?.endDate).toBe('2030-06-30');
    expect(store.draft()?.drawDate).toBe('');
    expect(store.dirty()).toBe(true);
    expect(root.querySelectorAll('[data-testid="terms-row"]')).toHaveLength(2);
    expect(api.reviewCalls).toHaveLength(0);
    store.saveEdits();
    expect(api.reviewCalls).toHaveLength(1);
    expect(api.reviewCalls[0]).toMatchObject({ action: 'save', overrides: { endDate: '2030-06-30', drawDate: null, minAge: null } });
  });

  it('accepts all fields at once', async () => {
    const { fixture, root } = await readWithFindings();
    click(root, 'terms-accept-all');
    fixture.detectChanges();
    expect(store.draft()).toMatchObject({ endDate: '2030-06-30', drawDate: '2030-07-05', minAge: '18' });
    expect(byId(root, 'terms-empty')).not.toBeNull();
    expect(api.reviewCalls).toHaveLength(0);
  });

  it('shows the API error, including the PDF message', async () => {
    api.queueResponse = { items: [makeCompetition({ termsUrl: 'https://example.com/t.pdf' })], total: 1 };
    api.termsError = 'That link is a PDF. Paste the text of the terms instead.';
    const { fixture, root } = await openEditor();
    click(root, 'terms-read');
    await settle(fixture);
    expect(byId(root, 'terms-error')?.textContent).toContain('Paste the text');
  });

  it('sends pasted text as text and clears it when another listing is selected', async () => {
    const { fixture, root } = await openEditor();
    click(root, 'terms-paste-toggle');
    fixture.detectChanges();
    const box = byId(root, 'terms-text') as HTMLTextAreaElement;
    expect((byId(root, 'terms-read-text') as HTMLButtonElement).disabled).toBe(true);
    box.value = 'Closes 30 June 2030';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    click(root, 'terms-read-text');
    await settle(fixture);
    expect(api.termsCalls).toEqual([{ competitionId: 'pending-1', text: 'Closes 30 June 2030' }]);
    store.select('pending-2');
    await settle(fixture);
    expect(byId(root, 'terms-text')).toBeNull();
    click(root, 'terms-paste-toggle');
    fixture.detectChanges();
    expect((byId(root, 'terms-text') as HTMLTextAreaElement).value).toBe('');
  });

  it('drops findings when another listing is selected', async () => {
    const { fixture, root } = await readWithFindings();
    expect(byId(root, 'terms-suggestions')).not.toBeNull();
    store.select('pending-2');
    await settle(fixture);
    expect(byId(root, 'terms-suggestions')).toBeNull();
    expect(byId(root, 'terms-row')).toBeNull();
  });
});

describe('ReviewQueue', () => {
  it('words the merged count as known URLs', async () => {
    store.load();
    const fixture = TestBed.createComponent(ReviewQueue);
    await settle(fixture);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('2 known URLs');
    expect(text).not.toContain('entry routes');
  });
});
describe('ReviewEditor suggested label', () => {
  function click(root: HTMLElement, id: string): void {
    (byId(root, id) as HTMLButtonElement).click();
  }
  async function openOther(suggestedLabel: string | null, slug = 'other'): Promise<{ fixture: ComponentFixture<ReviewEditor>; root: HTMLElement }> {
    api.queueResponse = {
      items: [makeCompetition({ labels: [makeLabel(slug, slug, 13)], suggestedLabel })],
      total: 1,
    };
    return openEditor();
  }
  it('renders a Books checkbox', async () => {
    const { root } = await openEditor();
    expect(byId(root, 'draft-label-books')).not.toBeNull();
  });
  it('shows the suggestion on an Other listing', async () => {
    const { root } = await openOther('Beauty');
    expect(byId(root, 'draft-suggested-label')?.textContent).toContain('Suggested label: Beauty');
  });
  it('hides the suggestion when the listing is not Other, and when there is none', async () => {
    const notOther = await openOther('Beauty', 'cars');
    expect(byId(notOther.root, 'draft-suggested-label')).toBeNull();
  });
  it('hides the row when no suggestion is held', async () => {
    const { root } = await openOther(null);
    expect(byId(root, 'draft-suggested-label')).toBeNull();
  });
  it('sends a null suggestion after Dismiss and Save', async () => {
    const { fixture, root } = await openOther('Beauty');
    click(root, 'draft-suggested-label-dismiss');
    fixture.detectChanges();
    expect(byId(root, 'draft-suggested-label')).toBeNull();
    store.saveEdits();
    expect(api.reviewCalls[0]).toMatchObject({ action: 'save', overrides: { suggestedLabel: null } });
  });
  it('sends a null suggestion after Other is unchecked', async () => {
    const { fixture, root } = await openOther('Beauty');
    const box = byId(root, 'draft-label-other') as HTMLInputElement;
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(byId(root, 'draft-suggested-label')).toBeNull();
    store.saveEdits();
    expect(api.reviewCalls[0]).toMatchObject({ overrides: { suggestedLabel: null } });
  });
});

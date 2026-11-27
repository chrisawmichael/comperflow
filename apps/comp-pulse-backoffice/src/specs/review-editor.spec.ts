import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { CompetitionChannel } from '@comp-pulse/shared-models';
import { ReviewEditor } from '../app/components/review-editor';
import { ReviewQueue } from '../app/components/review-queue';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { ReviewStore } from '../app/store/review-store';
import { FakeBackofficeApi, makeCompetition } from './fixtures';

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
      'draft-start-date',
      'draft-end-date',
      'draft-draw-date',
      'draft-prize',
      'draft-prize-description',
      'draft-description',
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
    toggle?.click();
    fixture.detectChanges();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    for (const id of [
      'draft-winners',
      'draft-min-age',
      'draft-eligibility',
      'draft-purchase-required',
      'draft-account-required',
      'draft-entry-requirements',
    ]) {
      expect(byId(root, id), id).not.toBeNull();
    }
    expect((byId(root, 'draft-winners') as HTMLInputElement).value).toBe('2');
    expect((byId(root, 'draft-purchase-required') as HTMLSelectElement).value).toBe('no');
  });

  it('writes edits to the draft and marks it dirty', async () => {
    const { fixture, root } = await openEditor();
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
    expect(tags).toEqual(['Original', 'Merged · same promoter and closing date', 'Merged · similar title (91%)']);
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

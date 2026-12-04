import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapturesPage } from '../app/pages/captures-page';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { FakeBackofficeApi, makeCapture } from './fixtures';

function setup(api = new FakeBackofficeApi()) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: BackofficeApiService, useValue: api }],
  });
  const fixture = TestBed.createComponent(CapturesPage);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { api, fixture, root };
}

afterEach(() => vi.restoreAllMocks());

describe('captures page', () => {
  it('links the page URL and the competition URL separately, with error and attempts', () => {
    const { root } = setup();
    const page = root.querySelector<HTMLAnchorElement>('[data-testid="capture-page-url"]')!;
    const entry = root.querySelector<HTMLAnchorElement>('[data-testid="capture-entry-url"]')!;
    expect(page.href).toBe('https://forum.example.com/thread/1');
    expect(page.rel).toContain('noopener');
    expect(entry.href).toBe('https://example.com/win-a-car');
    expect(root.querySelector('[data-testid="capture-error"]')?.textContent).toContain('no listings');
    expect(root.querySelector('[data-testid="capture-attempts"]')?.textContent).toContain('3 attempts');
  });

  it('shows only the page URL when the capture has no entry URL', () => {
    const api = new FakeBackofficeApi();
    api.captureItems = [makeCapture({ entryUrl: null, competitions: [] })];
    const { root } = setup(api);
    expect(root.querySelector('[data-testid="capture-page-url"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="capture-entry-url"]')).toBeNull();
  });

  it('loads page text only when Show page text is pressed', () => {
    const { api, fixture, root } = setup();
    expect(root.querySelector('[data-testid="capture-text"]')).toBeNull();
    expect(api.capturePageCalls).toEqual([]);
    root.querySelector<HTMLButtonElement>('[data-testid="capture-text-toggle"]')!.click();
    fixture.detectChanges();
    expect(api.capturePageCalls).toEqual(['cap-1']);
    expect(root.querySelector('[data-testid="capture-text"]')?.textContent).toContain('Page text of the capture');
  });

  it('retries a failed capture', () => {
    const { api, fixture, root } = setup();
    root.querySelector<HTMLButtonElement>('[data-testid="capture-retry"]')!.click();
    fixture.detectChanges();
    expect(api.retryCalls).toEqual(['cap-1']);
    expect(root.querySelector('[data-testid="captures-empty"]')).not.toBeNull();
  });

  it('clears a failed capture only after confirmation', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { api, fixture, root } = setup();
    const button = root.querySelector<HTMLButtonElement>('[data-testid="capture-clear"]')!;
    button.click();
    expect(api.clearCalls).toEqual([]);
    button.click();
    fixture.detectChanges();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(api.clearCalls).toEqual(['cap-1']);
  });

  it('shows the failed count in the header badge and per-status counts', () => {
    const { root } = setup();
    expect(root.querySelector('[data-testid="captures-badge"]')?.textContent?.trim()).toBe('1');
    expect(root.querySelector('[data-testid="captures-count-done"]')?.textContent).toBe('4');
    expect(root.querySelector('[data-testid="captures-count-all"]')?.textContent).toBe('6');
  });

  it('hides the badge at zero failures', () => {
    const api = new FakeBackofficeApi();
    api.captureItems = [];
    api.captureCounts = { pending: 0, processing: 0, done: 2, failed: 0 };
    const { root } = setup(api);
    expect(root.querySelector('[data-testid="captures-badge"]')).toBeNull();
  });

  it('switches the status filter', () => {
    const { api, fixture, root } = setup();
    root.querySelector<HTMLButtonElement>('[data-testid="captures-tab-pending"]')!.click();
    fixture.detectChanges();
    expect(api.captureRequests.at(-1)).toEqual({ status: 'pending', limit: 50 });
  });
});

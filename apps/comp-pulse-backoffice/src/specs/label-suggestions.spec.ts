import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { LabelSuggestions } from '../app/components/label-suggestions';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { ReviewStore } from '../app/store/review-store';
import { FakeBackofficeApi } from './fixtures';
let api: FakeBackofficeApi;
let store: ReviewStore;
beforeEach(() => {
  api = new FakeBackofficeApi();
  TestBed.configureTestingModule({
    providers: [{ provide: BackofficeApiService, useValue: api }],
  });
  store = TestBed.inject(ReviewStore);
});
async function showPanel(): Promise<HTMLElement> {
  store.load();
  const fixture: ComponentFixture<LabelSuggestions> = TestBed.createComponent(LabelSuggestions);
  TestBed.tick();
  fixture.detectChanges();
  await Promise.resolve();
  TestBed.tick();
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}
function items(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll('[data-testid="label-suggestion"]')).map((item) => (item.textContent ?? '').trim());
}
describe('LabelSuggestions panel', () => {
  it('lists each suggested name with its count', async () => {
    api.suggestionsResponse = { items: [{ name: 'Beauty', count: 6 }, { name: 'Pets', count: 3 }] };
    const root = await showPanel();
    expect(items(root)).toEqual(['Beauty (6)', 'Pets (3)']);
  });
  it('is hidden when there are no suggestions', async () => {
    const root = await showPanel();
    expect(root.querySelector('[data-testid="label-suggestions"]')).toBeNull();
  });
  it('does not fail the queue load when the suggestions request fails', async () => {
    api.failSuggestions = true;
    const root = await showPanel();
    expect(root.querySelector('[data-testid="label-suggestions"]')).toBeNull();
    expect(store.entities()).toHaveLength(2);
    expect(store.error()).toBeNull();
  });
});

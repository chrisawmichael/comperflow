import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminShell } from '../app/layout/admin-shell';
import { BackofficeApiService } from '../app/services/backoffice-api.service';
import { CapturesStore } from '../app/store/captures-store';
import { FakeBackofficeApi } from './fixtures';

function setup(api = new FakeBackofficeApi()) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: BackofficeApiService, useValue: api }],
  });
  TestBed.inject(CapturesStore).load();
  const fixture = TestBed.createComponent(AdminShell);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

afterEach(() => vi.restoreAllMocks());

describe('admin shell', () => {
  it('shows the shared header with navigation, refresh and the failed-capture badge', () => {
    const { root } = setup();
    expect(root.querySelector('[data-testid="nav-review"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="nav-captures"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="backoffice-refresh"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="captures-badge"]')?.textContent?.trim()).toBe('1');
  });

  it('hides the badge at zero failures', () => {
    const api = new FakeBackofficeApi();
    api.captureItems = [];
    api.captureCounts = { pending: 0, processing: 0, done: 2, failed: 0 };
    const { root } = setup(api);
    expect(root.querySelector('[data-testid="captures-badge"]')).toBeNull();
  });
});

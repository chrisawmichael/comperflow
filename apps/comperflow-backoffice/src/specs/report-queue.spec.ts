import { TestBed } from '@angular/core/testing';
import type { ReportedCompetition } from '@comperflow/shared-models';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ReportQueue } from '../app/components/report-queue';
import { BackofficeApiService } from '../app/services/backoffice-api.service';

function report(overrides: Partial<ReportedCompetition> = {}): ReportedCompetition {
  return {
    id: 'report-1',
    competitionId: 'comp-1',
    competitionTitle: 'Win a car',
    competitionUrl: 'https://example.com/win-a-car',
    competitionStatus: 'live',
    reason: 'dead-link',
    note: 'The entry page is 404',
    status: 'open',
    createdAt: '2026-11-01T10:00:00Z',
    resolvedAt: null,
    reporterName: 'Comper',
    ...overrides,
  };
}

function setup(items: ReportedCompetition[] = [report()]) {
  const api = {
    reports: vi.fn(() => of({ items, total: items.length })),
    resolveReport: vi.fn((request: { reportId: string; status: string }) => of({ id: request.reportId, status: request.status, resolvedAt: '2026-11-02T10:00:00Z' })),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: BackofficeApiService, useValue: api }],
  });
  const fixture = TestBed.createComponent(ReportQueue);
  fixture.detectChanges();
  return { api, fixture, root: fixture.nativeElement as HTMLElement };
}

describe('report queue', () => {
  it('lists open reports with the reason, reporter and note', () => {
    const { root } = setup();
    expect(root.querySelectorAll('[data-testid="report-item"]')).toHaveLength(1);
    expect(root.querySelector('[data-testid="report-reason"]')?.textContent).toContain('entry link');
    expect(root.textContent).toContain('Comper');
    expect(root.querySelector('[data-testid="report-note"]')?.textContent).toContain('404');
  });

  it('asks for open reports first', () => {
    const { api } = setup();
    expect(api.reports).toHaveBeenCalledWith({ status: 'open', limit: 50 });
  });

  it('resolves a report and drops it out of the open list', () => {
    const { api, fixture, root } = setup();
    root.querySelector<HTMLButtonElement>('[data-testid="report-resolve"]')!.click();
    fixture.detectChanges();
    expect(api.resolveReport).toHaveBeenCalledWith({ reportId: 'report-1', status: 'resolved' });
    expect(root.querySelectorAll('[data-testid="report-item"]')).toHaveLength(0);
    expect(root.querySelector('[data-testid="reports-empty"]')).not.toBeNull();
  });

  it('shows an empty state when there is nothing to triage', () => {
    const { root } = setup([]);
    expect(root.querySelector('[data-testid="reports-empty"]')?.textContent).toContain('No open reports');
  });
});

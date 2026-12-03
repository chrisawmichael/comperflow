import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { REPORT_REASONS, type ReportedCompetition, type ReportStatus } from '@comperflow/shared-models';
import { BackofficeApiService } from '../services/backoffice-api.service';

/**
 * Reader reports, triaged next to the review queue. Only open reports are shown by
 * default: a resolved or dismissed report is kept in the database but drops out of
 * the working list, and "All" is there to look one up again.
 */
@Component({
  selector: 'cf-report-queue',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './report-queue.html',
  styleUrl: './report-queue.css',
})
export class ReportQueue implements OnInit {
  private readonly api = inject(BackofficeApiService);

  protected readonly items = signal<readonly ReportedCompetition[]>([]);
  protected readonly total = signal(0);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busyId = signal<string | null>(null);
  protected readonly status = signal<ReportStatus | 'all'>('open');

  ngOnInit(): void {
    this.load();
  }

  protected show(status: ReportStatus | 'all'): void {
    this.status.set(status);
    this.load();
  }

  protected reasonLabel(reason: string): string {
    return REPORT_REASONS.find((option) => option.value === reason)?.label ?? reason;
  }

  protected when(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  protected resolve(report: ReportedCompetition, status: ReportStatus): void {
    this.busyId.set(report.id);
    this.error.set(null);
    this.api.resolveReport({ reportId: report.id, status }).subscribe({
      next: (result) => {
        this.busyId.set(null);
        this.items.update((items) =>
          items
            .map((item) => (item.id === result.id ? { ...item, status: result.status, resolvedAt: result.resolvedAt } : item))
            .filter((item) => this.status() === 'all' || item.status === this.status()),
        );
        this.notice.set(status === 'resolved' ? 'Report marked resolved.' : 'Report dismissed.');
      },
      error: () => {
        this.busyId.set(null);
        this.error.set('That report could not be updated.');
      },
    });
  }

  private load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.reports({ status: this.status(), limit: 50 }).subscribe({
      next: (response) => {
        this.items.set(response.items);
        this.total.set(response.total);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Reports could not be loaded.');
      },
    });
  }
}

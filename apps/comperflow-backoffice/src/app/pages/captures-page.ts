import { AccountMenu } from '@comperflow/auth';
import { ThemeToggle } from '@comperflow/theme';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CaptureReport } from '@comperflow/shared-models';
import { CapturesStore, type CaptureFilter } from '../store/captures-store';

/**
 * The capture spool report. Every page the extension sent is listed with the page it came from
 * and the competition's own link, which differ for a forum thread. Page text of a failed capture
 * is loaded only on request.
 */
@Component({
  selector: 'cf-captures',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ThemeToggle, AccountMenu],
  templateUrl: './captures-page.html',
  styleUrl: './captures-page.css',
})
export class CapturesPage implements OnInit {
  protected readonly store = inject(CapturesStore);
  protected readonly tabs: readonly { value: CaptureFilter; label: string }[] = [
    { value: 'failed', label: 'Failed' },
    { value: 'pending', label: 'Pending' },
    { value: 'processing', label: 'Processing' },
    { value: 'done', label: 'Done' },
    { value: 'all', label: 'All' },
  ];

  ngOnInit(): void {
    this.store.load();
  }

  protected count(tab: CaptureFilter): number {
    const counts = this.store.counts();
    return tab === 'all' ? counts.pending + counts.processing + counts.done + counts.failed : counts[tab];
  }

  /** Distinct competition links of a capture, the first listing's entry URL included. */
  protected entryLinks(capture: CaptureReport): readonly { url: string; title: string }[] {
    const links = capture.competitions.map((listing) => ({ url: listing.url, title: listing.title }));
    if (capture.entryUrl && !links.some((link) => link.url === capture.entryUrl)) {
      links.unshift({ url: capture.entryUrl, title: capture.pageTitle });
    }
    return links;
  }

  protected showsText(id: string): boolean {
    return id in this.store.pageText();
  }

  protected toggleText(capture: CaptureReport): void {
    if (this.showsText(capture.id)) {
      this.store.hidePage(capture.id);
    } else {
      this.store.loadPage(capture.id);
    }
  }

  protected clear(capture: CaptureReport): void {
    if (window.confirm(`Clear this failed capture of "${capture.pageTitle || capture.pageUrl}"? Its saved page text is deleted.`)) {
      this.store.clear(capture.id);
    }
  }

  protected when(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
}

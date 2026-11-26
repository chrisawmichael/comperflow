import { AccountMenu } from '@comp-pulse/auth';
import { ThemeToggle } from '@comp-pulse/theme';
import { ChangeDetectionStrategy, Component, OnInit, effect, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { TrackingState } from '@comp-pulse/shared-models';
import { CompetitionTable } from '../components/competition-table';
import { CompetitionTiles } from '../components/competition-tiles';
import { FilterBar } from '../components/filter-bar';
import { PageMetaService, directoryMeta } from '../services/page-meta.service';
import { CompetitionStore } from '../store/competition-store';

@Component({
  selector: 'cp-directory',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterBar, CompetitionTable, CompetitionTiles, ThemeToggle, AccountMenu],
  templateUrl: './directory-page.html',
  styleUrl: './directory-page.css',
})
export class DirectoryPage implements OnInit {
  protected readonly store = inject(CompetitionStore);
  private readonly router = inject(Router);
  private readonly pageMeta = inject(PageMetaService);

  constructor() {
    effect(() => {
      const included = this.store
        .labelOptions()
        .filter((option) => option.state === 'include')
        .map((option) => option.label);
      this.pageMeta.set(directoryMeta(included));
    });
  }

  ngOnInit(): void {
    this.store.load();
  }

  protected track(competitionId: string): void {
    this.redirectIfAnonymous(this.store.toggleTracking(competitionId));
  }

  protected setTracking(competitionId: string, state: TrackingState): void {
    this.redirectIfAnonymous(this.store.setTracking(competitionId, state));
  }

  /** Tracking needs an account, so an anonymous visitor goes to the login page and returns here afterwards. */
  private redirectIfAnonymous(allowed: boolean): void {
    if (!allowed) {
      void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
    }
  }
}

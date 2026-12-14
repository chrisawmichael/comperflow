import { AccountMenu } from '@comperflow/auth';
import { ThemeToggle } from '@comperflow/theme';
import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { TrackingState } from '@comperflow/shared-models';
import { CompetitionTable } from '../components/competition-table';
import { CompetitionTiles } from '../components/competition-tiles';
import { FilterBar } from '../components/filter-bar';
import { formatPrize } from '../models/view';
import { PageMetaService, directoryMeta } from '../services/page-meta.service';
import { CompetitionStore } from '../store/competition-store';

@Component({
  selector: 'cf-directory',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterBar, CompetitionTable, CompetitionTiles, ThemeToggle, AccountMenu, RouterLink],
  templateUrl: './directory-page.html',
  styleUrl: './directory-page.css',
})
export class DirectoryPage implements OnInit {
  protected readonly store = inject(CompetitionStore);
  private readonly router = inject(Router);
  private readonly pageMeta = inject(PageMetaService);
  /** "£1,250", or "£0" before anything with a stated prize value is entered. */
  protected readonly enteredValueText = computed(() => formatPrize(this.store.enteredValue()));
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

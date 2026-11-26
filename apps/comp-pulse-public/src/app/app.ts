import { ThemeToggle } from '@comp-pulse/theme';
import { ChangeDetectionStrategy, Component, OnInit, effect, inject } from '@angular/core';
import { CompetitionTable } from './components/competition-table';
import { CompetitionTiles } from './components/competition-tiles';
import { FilterBar } from './components/filter-bar';
import { PageMetaService, directoryMeta } from './services/page-meta.service';
import { CompetitionStore } from './store/competition-store';

@Component({
  selector: 'cp-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterBar, CompetitionTable, CompetitionTiles, ThemeToggle],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  protected readonly store = inject(CompetitionStore);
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
    this.store.toggleTracking(competitionId);
  }
}

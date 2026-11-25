import { ThemeToggle } from '@comp-pulse/theme';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { CompetitionTable } from './components/competition-table';
import { CompetitionTiles } from './components/competition-tiles';
import { FilterBar } from './components/filter-bar';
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

  ngOnInit(): void {
    this.store.load();
  }

  protected track(competitionId: string): void {
    this.store.toggleTracking(competitionId);
  }
}

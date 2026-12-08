import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AccountMenu } from '@comperflow/auth';
import { ThemeToggle } from '@comperflow/theme';
import { filter, map, startWith } from 'rxjs';
import { CapturesStore } from '../store/captures-store';
import { ReviewStore } from '../store/review-store';

/** The header every backoffice page shares: brand, navigation, theme, refresh and account menu. */
@Component({
  selector: 'cf-admin-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ThemeToggle, AccountMenu],
  templateUrl: './admin-shell.html',
  styleUrl: './admin-shell.css',
})
export class AdminShell {
  private readonly router = inject(Router);
  private readonly review = inject(ReviewStore);
  protected readonly captures = inject(CapturesStore);

  private readonly onCaptures = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      startWith(null),
      map(() => this.router.url.split(/[?#]/)[0].startsWith('/captures')),
    ),
    { initialValue: false },
  );
  protected readonly loading = computed(() => (this.onCaptures() ? this.captures.loading() : this.review.loading()));

  /** Reloads whichever page is showing. */
  protected refresh(): void {
    if (this.onCaptures()) {
      this.captures.load();
    } else {
      this.review.refresh();
    }
  }
}

import { AccountMenu } from '@comp-pulse/auth';
import { ThemeToggle } from '@comp-pulse/theme';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { PublishedScreen } from '../components/published-screen';
import { ReviewEditor } from '../components/review-editor';
import { ReviewQueue } from '../components/review-queue';
import { ReviewStore } from '../store/review-store';

@Component({
  selector: 'cp-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PublishedScreen, ReviewEditor, ReviewQueue, ThemeToggle, AccountMenu],
  templateUrl: './review-page.html',
  styleUrl: './review-page.css',
})
export class ReviewPage implements OnInit {
  protected readonly store = inject(ReviewStore);

  protected readonly view = signal<'review' | 'published'>('review');

  protected show(view: 'review' | 'published'): void {
    if (this.view() === view) {
      return;
    }
    this.view.set(view);
    if (view === 'review') {
      // Listings may have been edited or deleted on the other screen.
      this.store.load();
    }
  }

  ngOnInit(): void {
    this.store.load();
  }
}

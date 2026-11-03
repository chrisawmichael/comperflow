import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { ReviewEditor } from './components/review-editor';
import { ReviewQueue } from './components/review-queue';
import { ReviewStore } from './store/review-store';

@Component({
  selector: 'cp-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReviewEditor, ReviewQueue],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  protected readonly store = inject(ReviewStore);

  ngOnInit(): void {
    this.store.load();
  }
}

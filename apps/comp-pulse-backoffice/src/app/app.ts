import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { AuditTrail } from './components/audit-trail';
import { ReviewEditor } from './components/review-editor';
import { ReviewQueue } from './components/review-queue';
import { ReviewStore } from './store/review-store';
import { formatDateTime } from './models/review';

@Component({
  selector: 'cp-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AuditTrail, ReviewEditor, ReviewQueue],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  protected readonly store = inject(ReviewStore);
  protected readonly formatDateTime = formatDateTime;

  ngOnInit(): void {
    this.store.load();
  }
}

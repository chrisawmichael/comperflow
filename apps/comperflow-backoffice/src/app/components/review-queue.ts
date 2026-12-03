import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ReviewStore } from '../store/review-store';
import {
  QUEUE_FILTERS,
  actionLabel,
  actionButtonStyle,
  formatDate,
  formatLabels,
  formatPrize,
  type ReviewQueueFilter,
} from '../models/review';

@Component({
  selector: 'cf-review-queue',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './review-queue.html',
  styleUrl: './review-queue.css',
})
export class ReviewQueue {
  protected readonly store = inject(ReviewStore);
  protected readonly filters = QUEUE_FILTERS;
  protected readonly formatDate = formatDate;
  protected readonly actionLabel = actionLabel;
  protected readonly actionStyle = actionButtonStyle;
  protected readonly formatPrize = formatPrize;
  protected readonly formatLabels = formatLabels;

  protected setFilter(filter: ReviewQueueFilter): void {
    this.store.setQueueFilter(filter);
  }

  protected setSearch(event: Event): void {
    this.store.setSearch((event.target as HTMLInputElement).value);
  }
}

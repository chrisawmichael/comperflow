import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ReviewStore } from '../store/review-store';
import { eventLabel, formatDateTime, similarityLabel } from '../models/review';

@Component({
  selector: 'cp-audit-trail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './audit-trail.html',
  styleUrl: './audit-trail.css',
})
export class AuditTrail {
  protected readonly store = inject(ReviewStore);
  protected readonly eventLabel = eventLabel;
  protected readonly similarityLabel = similarityLabel;
  protected readonly formatDateTime = formatDateTime;
}

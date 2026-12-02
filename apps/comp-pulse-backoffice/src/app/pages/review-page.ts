import { AccountMenu } from '@comp-pulse/auth';
import { ThemeToggle } from '@comp-pulse/theme';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { LabelSuggestions } from '../components/label-suggestions';
import { ReportQueue } from '../components/report-queue';
import { ReviewEditor } from '../components/review-editor';
import { ReviewQueue } from '../components/review-queue';
import { ReviewStore } from '../store/review-store';

@Component({
  selector: 'cp-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LabelSuggestions, ReportQueue, ReviewEditor, ReviewQueue, ThemeToggle, AccountMenu],
  templateUrl: './review-page.html',
  styleUrl: './review-page.css',
})
export class ReviewPage implements OnInit {
  protected readonly store = inject(ReviewStore);

  ngOnInit(): void {
    this.store.load();
  }
}

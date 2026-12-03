import { AccountMenu } from '@comperflow/auth';
import { ThemeToggle } from '@comperflow/theme';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { LabelSuggestions } from '../components/label-suggestions';
import { ReportQueue } from '../components/report-queue';
import { ReviewEditor } from '../components/review-editor';
import { ReviewQueue } from '../components/review-queue';
import { ReviewStore } from '../store/review-store';

@Component({
  selector: 'cf-review',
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

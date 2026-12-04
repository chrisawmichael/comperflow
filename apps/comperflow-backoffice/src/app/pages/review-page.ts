import { AccountMenu } from '@comperflow/auth';
import { ThemeToggle } from '@comperflow/theme';
import { ChangeDetectionStrategy, Component, OnInit, inject } from '@angular/core';
import { LabelSuggestions } from '../components/label-suggestions';
import { ReportQueue } from '../components/report-queue';
import { ReviewEditor } from '../components/review-editor';
import { ReviewQueue } from '../components/review-queue';
import { RouterLink } from '@angular/router';
import { CapturesStore } from '../store/captures-store';
import { ReviewStore } from '../store/review-store';

@Component({
  selector: 'cf-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, LabelSuggestions, ReportQueue, ReviewEditor, ReviewQueue, ThemeToggle, AccountMenu],
  templateUrl: './review-page.html',
  styleUrl: './review-page.css',
})
export class ReviewPage implements OnInit {
  protected readonly store = inject(ReviewStore);
  protected readonly captures = inject(CapturesStore);

  ngOnInit(): void {
    this.store.load();
    this.captures.load();
  }
}

import { AccountMenu, AuthStore } from '@comperflow/auth';
import { ThemeToggle } from '@comperflow/theme';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  MAX_COMMENT_LENGTH,
  MAX_REPORT_NOTE_LENGTH,
  REPORT_REASONS,
  entryLinkTarget,
  type CompetitionComment,
  type CompetitionDetailResponse,
  type ReportReason,
} from '@comperflow/shared-models';
import { ClampedText } from '../components/clamped-text';
import { EntryRequirements } from '../components/entry-requirements';
import { SiblingRoutes } from '../components/sibling-routes';
import { buildThreads, formatCommentDate } from '../models/comment-thread';
import { drawDateText, endDateLabel, formatDate, formatPrize } from '../models/view';
import { CompetitionApiService } from '../services/competition-api.service';
import { PageMetaService, competitionMeta } from '../services/page-meta.service';

@Component({
  selector: 'cf-competition',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccountMenu, ClampedText, EntryRequirements, SiblingRoutes, RouterLink, ThemeToggle],
  templateUrl: './competition-page.html',
  styleUrl: './competition-page.css',
})
export class CompetitionPage implements OnInit {
  protected readonly auth = inject(AuthStore);
  protected readonly reasons = REPORT_REASONS;
  protected readonly maxComment = MAX_COMMENT_LENGTH;
  protected readonly maxNote = MAX_REPORT_NOTE_LENGTH;
  protected readonly entryLinkTarget = entryLinkTarget;
  protected readonly formatCommentDate = formatCommentDate;

  private readonly api = inject(CompetitionApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly pageMeta = inject(PageMetaService);
  private readonly destroyRef = inject(DestroyRef);

  /** Which section the jump links mark as current; the top of the record when nothing is chosen. */
  private readonly fragment = toSignal(this.route.fragment, { initialValue: null });
  protected readonly section = computed(() => this.fragment() ?? 'details');

  protected readonly detail = signal<CompetitionDetailResponse | null>(null);
  protected readonly competition = computed(() => this.detail()?.competition ?? null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly comments = signal<readonly CompetitionComment[]>([]);
  protected readonly threads = computed(() => buildThreads(this.comments()));
  protected readonly replyTo = signal<CompetitionComment | null>(null);
  protected readonly draft = signal('');
  protected readonly posting = signal(false);
  protected readonly commentError = signal<string | null>(null);

  protected readonly reporting = signal(false);
  protected readonly reportReason = signal<ReportReason>('dead-link');
  protected readonly reportNote = signal('');
  protected readonly reported = signal(false);
  protected readonly sendingReport = signal(false);
  protected readonly reportError = signal<string | null>(null);

  protected readonly notice = signal<string | null>(null);

  protected readonly endDate = computed(() => formatDate(this.competition()?.endDate ?? null));
  protected readonly closing = computed(() => endDateLabel(this.competition()?.endDate ?? null));
  protected readonly prize = computed(() => formatPrize(this.competition()?.prizeValue ?? null));
  protected readonly draw = computed(() => drawDateText(this.competition()?.drawDate ?? null));

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.error.set('No competition was named in the address.');
      this.loading.set(false);
      return;
    }
    this.load(id);
  }

  /** Tracking needs an account, so an anonymous visitor is sent to sign in and comes back here. */
  protected signIn(): void {
    void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
  }

  protected replyToComment(comment: CompetitionComment): void {
    if (!this.auth.isAuthenticated()) {
      this.signIn();
      return;
    }
    this.replyTo.set(comment);
    this.commentError.set(null);
  }

  protected cancelReply(): void {
    this.replyTo.set(null);
  }

  protected postComment(): void {
    const competition = this.competition();
    const content = this.draft().trim();
    if (!competition) {
      return;
    }
    if (!this.auth.isAuthenticated()) {
      this.signIn();
      return;
    }
    if (!content) {
      this.commentError.set('Write something first.');
      return;
    }
    if (content.length > MAX_COMMENT_LENGTH) {
      this.commentError.set(`Comments are limited to ${MAX_COMMENT_LENGTH} characters.`);
      return;
    }

    this.posting.set(true);
    this.commentError.set(null);
    this.api
      .addComment({ competitionId: competition.id, content, parentId: this.replyTo()?.id ?? null })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (comment) => {
          this.comments.update((comments) => [...comments, comment]);
          this.draft.set('');
          this.replyTo.set(null);
          this.posting.set(false);
          this.notice.set('Comment posted.');
        },
        error: (error: unknown) => {
          this.posting.set(false);
          this.commentError.set(describeError(error, 'Your comment could not be posted.'));
        },
      });
  }

  protected submitReport(): void {
    const competition = this.competition();
    if (!competition) {
      return;
    }
    if (!this.auth.isAuthenticated()) {
      this.signIn();
      return;
    }

    this.sendingReport.set(true);
    this.reportError.set(null);
    this.api
      .reportCompetition({
        competitionId: competition.id,
        reason: this.reportReason(),
        note: this.reportNote().trim() || null,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.sendingReport.set(false);
          this.reporting.set(false);
          this.reported.set(true);
          this.reportNote.set('');
          this.notice.set('Thanks — we will check this listing.');
        },
        error: (error: unknown) => {
          this.sendingReport.set(false);
          this.reportError.set(describeError(error, 'The report could not be sent.'));
        },
      });
  }

  private load(id: string): void {
    this.loading.set(true);
    this.api
      .competitionDetail(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.detail.set(detail);
          this.comments.set(detail.comments ?? []);
          this.pageMeta.set(competitionMeta(detail.competition.title));
          this.loading.set(false);
        },
        error: () => {
          this.error.set('That competition could not be loaded. It may have been removed.');
          this.loading.set(false);
        },
      });
  }
}

/** Turns an HTTP failure into one sentence a reader can act on. */
export function describeError(error: unknown, fallback: string): string {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401) {
    return 'Your session has expired. Sign in again and retry.';
  }
  if (status === 429) {
    return 'Too many attempts in a short time. Try again in a few minutes.';
  }
  if (status === 400) {
    return 'The server rejected that. Check the text and try again.';
  }
  return fallback;
}

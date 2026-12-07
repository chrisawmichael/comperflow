import { provideRouter } from '@angular/router';
import { ActivatedRoute } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { AuthStore } from '@comperflow/auth';
import type { CompetitionComment, CompetitionDetailResponse } from '@comperflow/shared-models';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CompetitionPage } from '../app/pages/competition-page';
import { CompetitionApiService } from '../app/services/competition-api.service';
import { FakeAuthStore, makeCompetition } from './fixtures';

const ID = '20000000-0000-4000-8000-000000000004';

function comment(id: string, parentId: string | null, content: string): CompetitionComment {
  return {
    id,
    competitionId: ID,
    userId: 'user-1',
    userName: 'Comper',
    parentId,
    content,
    isPinned: false,
    createdAt: '2026-11-01T10:00:00Z',
    updatedAt: '2026-11-01T10:00:00Z',
  };
}

function detail(comments: CompetitionComment[] = []): CompetitionDetailResponse {
  return {
    competition: makeCompetition({ id: ID, title: 'Win a car', commentsCount: comments.length }),
    channels: [],
    forums: [],
    comments,
  };
}

async function render(
  options: { comments?: CompetitionComment[]; signedIn?: boolean; api?: Record<string, unknown> } = {},
): Promise<{
  root: HTMLElement;
  fixture: { detectChanges: () => void };
  api: { addComment: ReturnType<typeof vi.fn>; reportCompetition: ReturnType<typeof vi.fn> };
}> {
  const auth = new FakeAuthStore();
  if (options.signedIn === false) {
    auth.signedOut();
  }
  const api = {
    competitionDetail: vi.fn(() => of(detail(options.comments ?? []))),
    addComment: vi.fn((request: { content: string; parentId?: string | null }) =>
      of(comment('new', request.parentId ?? null, request.content)),
    ),
    reportCompetition: vi.fn(() =>
      of({ id: 'r1', competitionId: ID, reason: 'dead-link', note: null, status: 'open', createdAt: '' }),
    ),
    ...(options.api ?? {}),
  };
  await TestBed.configureTestingModule({
    imports: [CompetitionPage],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => ID } }, fragment: of(null) } },
      { provide: CompetitionApiService, useValue: api },
      { provide: AuthStore, useValue: auth },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(CompetitionPage);
  fixture.detectChanges();
  return { root: fixture.nativeElement as HTMLElement, fixture, api };
}

describe('competition page', () => {
  it('shows the listing and groups the thread', async () => {
    const { root } = await render({
      comments: [comment('a', null, 'Any cash alternative?'), comment('b', 'a', 'Yes, £500.')],
    });
    expect(root.querySelector('[data-testid="detail-title"]')?.textContent).toContain('Win a car');
    expect(root.querySelector('[data-testid="comment-count"]')?.textContent?.trim()).toBe('2');
    expect(root.querySelectorAll('[data-testid="comment"]')).toHaveLength(1);
    expect(root.querySelectorAll('[data-testid="comment-reply"]')).toHaveLength(1);
    expect(root.textContent).toContain('Yes, £500.');
  });

  it('posts a comment and adds it to the thread', async () => {
    const { root, fixture, api } = await render();
    const textarea = root.querySelector<HTMLTextAreaElement>('[data-testid="comment-input"]')!;
    textarea.value = '  Good luck everyone  ';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="post-comment"]')!.click();
    fixture.detectChanges();
    expect(api.addComment).toHaveBeenCalledWith({ competitionId: ID, content: 'Good luck everyone', parentId: null });
    expect(root.querySelectorAll('[data-testid="comment"]')).toHaveLength(1);
    expect(root.textContent).toContain('Good luck everyone');
  });

  it('asks anonymous visitors to sign in instead of composing', async () => {
    const { root } = await render({ signedIn: false });
    expect(root.querySelector('[data-testid="comment-input"]')).toBeNull();
    expect(root.querySelector('[data-testid="comment-sign-in"]')?.textContent).toContain('Sign in');
  });

  it('sends a report with the chosen reason and note', async () => {
    const { root, fixture, api } = await render();
    root.querySelector<HTMLButtonElement>('[data-testid="open-report"]')!.click();
    fixture.detectChanges();
    (root.querySelector('input[value="wrong-prize"]') as HTMLInputElement).click();
    fixture.detectChanges();
    const note = root.querySelector<HTMLTextAreaElement>('[data-testid="report-note"]')!;
    note.value = 'Terms say a voucher';
    note.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="send-report"]')!.click();
    fixture.detectChanges();
    expect(api.reportCompetition).toHaveBeenCalledWith({
      competitionId: ID,
      reason: 'wrong-prize',
      note: 'Terms say a voucher',
    });
    expect(root.querySelector('[data-testid="report-sent"]')).not.toBeNull();
  });
});

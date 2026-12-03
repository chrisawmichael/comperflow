import type { CompetitionComment } from '@comperflow/shared-models';
import { describe, expect, it } from 'vitest';
import { buildThreads, formatCommentDate } from '../app/models/comment-thread';

function comment(id: string, parentId: string | null = null, createdAt = '2026-11-01T10:00:00Z'): CompetitionComment {
  return {
    id,
    competitionId: 'comp',
    userId: 'user',
    userName: 'A user',
    parentId,
    content: id,
    isPinned: false,
    createdAt,
    updatedAt: createdAt,
  };
}

describe('comment threads', () => {
  it('keeps top-level comments in order with their replies', () => {
    const threads = buildThreads([comment('a'), comment('b', 'a'), comment('c'), comment('d', 'a')]);
    expect(threads.map((thread) => thread.root.id)).toEqual(['a', 'c']);
    expect(threads[0].replies.map((reply) => reply.id)).toEqual(['b', 'd']);
    expect(threads[1].replies).toEqual([]);
  });

  it('shows a reply to a reply under the same root rather than nesting deeper', () => {
    const threads = buildThreads([comment('a'), comment('b', 'a'), comment('c', 'b'), comment('d', 'c')]);
    expect(threads).toHaveLength(1);
    expect(threads[0].replies.map((reply) => reply.id)).toEqual(['b', 'c', 'd']);
  });

  it('treats a reply whose parent is missing as a top-level comment', () => {
    const threads = buildThreads([comment('a'), comment('orphan', 'gone')]);
    expect(threads.map((thread) => thread.root.id)).toEqual(['a', 'orphan']);
  });

  it('does not loop forever on a parent cycle', () => {
    const threads = buildThreads([comment('a', 'b'), comment('b', 'a')]);
    expect(threads.length).toBeGreaterThan(0);
  });

  it('formats a date and hides a malformed one', () => {
    expect(formatCommentDate('2026-11-12T09:00:00Z')).toBe('12 Nov 2026');
    expect(formatCommentDate('not a date')).toBe('');
  });
});

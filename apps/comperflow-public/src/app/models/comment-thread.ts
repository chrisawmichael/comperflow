import type { CompetitionComment } from '@comperflow/shared-models';

/** A top-level comment with every reply under it, replies to replies included. */
export interface CommentThread {
  readonly root: CompetitionComment;
  readonly replies: readonly CompetitionComment[];
}

/**
 * Groups the flat list api_get_competition returns into threads.
 *
 * The API already orders pinned comments first and then oldest first, and this
 * keeps that order: top-level comments in the order given, each one's replies in
 * the order given. A reply whose parent is missing (deleted, or never in the
 * list) is shown as a top-level comment rather than dropped.
 */
export function buildThreads(comments: readonly CompetitionComment[]): CommentThread[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const roots = new Map<string, CompetitionComment>();
  const replies = new Map<string, CompetitionComment[]>();

  for (const comment of comments) {
    let root: CompetitionComment = comment;
    const seen = new Set<string>([comment.id]);
    while (root.parentId) {
      const parent = byId.get(root.parentId);
      if (!parent) {
        break;
      }
      if (seen.has(parent.id)) {
        // A cycle in the data: show this comment on its own rather than lose it.
        root = comment;
        break;
      }
      seen.add(parent.id);
      root = parent;
    }

    if (root.id === comment.id) {
      roots.set(comment.id, comment);
      continue;
    }
    const list = replies.get(root.id) ?? [];
    list.push(comment);
    replies.set(root.id, list);
  }

  return [...roots.values()].map((root) => ({ root, replies: replies.get(root.id) ?? [] }));
}

/** "12 Nov 2026" in the reader's locale, or an empty string for a malformed date. */
export function formatCommentDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

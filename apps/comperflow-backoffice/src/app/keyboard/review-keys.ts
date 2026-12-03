import type { ReviewAction } from '@comperflow/shared-models';

/** True when the key press belongs to a text field, so no shortcut may fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || target.closest('input, textarea, select') !== null;
}

/**
 * Review gate shortcuts, never while typing:
 *   Ctrl/Cmd + Enter                approve & publish
 *   Ctrl/Cmd + Backspace, or Delete reject
 * Delete alone is accepted because reject is reversible (Reopen). Permanent delete is
 * never bound to a key.
 */
export function reviewKeyAction(event: KeyboardEvent): Extract<ReviewAction, 'approve' | 'reject'> | null {
  if (event.defaultPrevented || event.altKey || event.repeat || isTypingTarget(event.target)) {
    return null;
  }
  const command = event.ctrlKey || event.metaKey;
  if (command && event.key === 'Enter') {
    return 'approve';
  }
  if ((command && event.key === 'Backspace') || (!command && !event.shiftKey && event.key === 'Delete')) {
    return 'reject';
  }
  return null;
}

import type { TrackingState } from '@comp-pulse/shared-models';

export type TableKeyAction =
  | { readonly kind: 'move'; readonly step: 1 | -1 }
  | { readonly kind: 'open' }
  | { readonly kind: 'track'; readonly state: TrackingState };

/** True when the key press belongs to a text field, so no shortcut may fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null;
}

/**
 * Maps a key press to a table action, or null to leave it alone.
 *   J / ArrowDown  next row        K / ArrowUp  previous row
 *   O / Enter      open entry page E entered · I ignored · U not tracked
 * Enter only counts when the row itself has focus, so Enter on a button or link inside the
 * row keeps its normal meaning. Presses with Ctrl, Cmd or Alt are never shortcuts.
 */
export function tableKeyAction(event: KeyboardEvent, rowFocused: boolean): TableKeyAction | null {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) {
    return null;
  }
  switch (event.key) {
    case 'j':
    case 'J':
    case 'ArrowDown':
      return { kind: 'move', step: 1 };
    case 'k':
    case 'K':
    case 'ArrowUp':
      return { kind: 'move', step: -1 };
    case 'o':
    case 'O':
      return { kind: 'open' };
    case 'Enter':
      return rowFocused ? { kind: 'open' } : null;
    case 'e':
    case 'E':
      return { kind: 'track', state: 'entered' };
    case 'i':
    case 'I':
      return { kind: 'track', state: 'ignored' };
    case 'u':
    case 'U':
      return { kind: 'track', state: 'neutral' };
    default:
      return null;
  }
}

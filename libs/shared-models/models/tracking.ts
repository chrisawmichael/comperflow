/**
 * Tri-state tracking model.
 *
 * Neutral ➔ Entered ➔ Ignored ➔ Neutral. The third transition is the point of
 * the whole feature: unlike legacy competition sites, a tracked listing can be
 * reverted to a completely unselected state.
 */
export type TrackingState = 'neutral' | 'entered' | 'ignored';

export const TRACKING_STATES = ['neutral', 'entered', 'ignored'] as const;

export const TRACKING_CYCLE: Readonly<Record<TrackingState, TrackingState>> = {
  neutral: 'entered',
  entered: 'ignored',
  ignored: 'neutral',
};

export interface TrackingCounts {
  readonly all: number;
  readonly neutral: number;
  readonly entered: number;
  readonly ignored: number;
}

export interface Trackable {
  readonly trackingState: TrackingState;
}

export function isTrackingState(value: unknown): value is TrackingState {
  return value === 'neutral' || value === 'entered' || value === 'ignored';
}

/** Advances one step around the tri-state cycle (Neutral → Entered → Ignored → Neutral). */
export function nextTrackingState(state: TrackingState): TrackingState {
  return TRACKING_CYCLE[state];
}

export function trackingLabel(state: TrackingState): string {
  switch (state) {
    case 'neutral':
      return 'Not tracked';
    case 'entered':
      return 'Entered';
    case 'ignored':
      return 'Ignored';
  }
}

export function trackingActionLabel(state: TrackingState): string {
  switch (state) {
    case 'neutral':
      return 'Mark as entered';
    case 'entered':
      return 'Mark as ignored';
    case 'ignored':
      return 'Reset to neutral';
  }
}

export function summarizeTracking(items: readonly Trackable[]): TrackingCounts {
  const counts = { neutral: 0, entered: 0, ignored: 0 };
  for (const item of items) {
    counts[item.trackingState] += 1;
  }
  return { all: items.length, ...counts };
}

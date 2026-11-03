import { describe, expect, it } from 'vitest';
import {
  TRACKING_CYCLE,
  nextTrackingState,
  summarizeTracking,
  trackingActionLabel,
  trackingLabel,
} from '@comp-pulse/shared-models';
import { withTrackingState } from '../app/signals/tracking-update';
import { makeCompetition } from './fixtures';

describe('tri-state tracking cycle', () => {
  it('cycles Neutral → Entered → Ignored → Neutral', () => {
    expect(nextTrackingState('neutral')).toBe('entered');
    expect(nextTrackingState('entered')).toBe('ignored');
    expect(nextTrackingState('ignored')).toBe('neutral');
  });

  it('returns to the exact starting state after three advances', () => {
    let state = nextTrackingState('neutral');
    state = nextTrackingState(state);
    state = nextTrackingState(state);
    expect(state).toBe('neutral');
    expect(TRACKING_CYCLE['ignored']).toBe('neutral');
  });

  it('describes each state and its next action', () => {
    expect(trackingLabel('neutral')).toBe('Not tracked');
    expect(trackingLabel('entered')).toBe('Entered');
    expect(trackingLabel('ignored')).toBe('Ignored');
    expect(trackingActionLabel('ignored')).toMatch(/neutral/i);
  });
});

describe('summarizeTracking', () => {
  it('counts every state including the total', () => {
    const counts = summarizeTracking([
      { trackingState: 'entered' },
      { trackingState: 'entered' },
      { trackingState: 'ignored' },
      { trackingState: 'neutral' },
      { trackingState: 'neutral' },
      { trackingState: 'neutral' },
    ]);

    expect(counts).toEqual({ all: 6, neutral: 3, entered: 2, ignored: 1 });
  });

  it('handles an empty catalogue', () => {
    expect(summarizeTracking([])).toEqual({ all: 0, neutral: 0, entered: 0, ignored: 0 });
  });
});

describe('withTrackingState', () => {
  it('replaces exactly one competition without mutating the original', () => {
    const first = makeCompetition({ trackingState: 'neutral' });
    const second = makeCompetition({ trackingState: 'neutral' });
    const items = [first, second];

    const updated = withTrackingState(items, first.id, 'entered');

    expect(updated).not.toBe(items);
    expect(updated[0].trackingState).toBe('entered');
    expect(updated[1]).toBe(second);
    expect(items[0].trackingState).toBe('neutral');
  });

  it('returns the same array when nothing changes', () => {
    const items = [makeCompetition({ trackingState: 'entered' })];
    expect(withTrackingState(items, items[0].id, 'entered')).toBe(items);
    expect(withTrackingState(items, 'missing-id', 'ignored')).toBe(items);
  });
});

import { describe, expect, it } from 'vitest';
import {
  daysRemaining,
  drawDateText,
  endDateLabel,
  formatDate,
  formatPrize,
  formatRelativeTime,
  nextChipState,
} from '../app/models/view';

const TODAY = new Date(2026, 10, 2); // 2 November 2026, local time

describe('include / exclude chips', () => {
  it('a click cycles none, include, exclude; right-click jumps to exclude or clears it', () => {
    expect(nextChipState(undefined, 'cycle')).toBe('include');
    expect(nextChipState('include', 'cycle')).toBe('exclude');
    expect(nextChipState('exclude', 'cycle')).toBeNull();
    expect(nextChipState(undefined, 'exclude')).toBe('exclude');
    expect(nextChipState('include', 'exclude')).toBe('exclude');
    expect(nextChipState('exclude', 'exclude')).toBeNull();
  });
});
describe('date helpers', () => {
  it('computes whole days remaining in UTC', () => {
    expect(daysRemaining('2026-11-02', TODAY)).toBe(0);
    expect(daysRemaining('2026-11-04', TODAY)).toBe(2);
    expect(daysRemaining('2026-10-30', TODAY)).toBe(-3);
    expect(daysRemaining(null, TODAY)).toBeNull();
    expect(daysRemaining('not-a-date', TODAY)).toBeNull();
  });

  it('labels closing dates for humans', () => {
    expect(endDateLabel(null, TODAY)).toBe('No closing date');
    expect(endDateLabel('2026-11-02', TODAY)).toBe('Ends today');
    expect(endDateLabel('2026-11-03', TODAY)).toBe('Ends tomorrow');
    expect(endDateLabel('2026-11-12', TODAY)).toBe('Ends in 10 days');
    expect(endDateLabel('2027-02-01', TODAY)).toBe('Over a month left');
    expect(endDateLabel('2026-10-01', TODAY)).toBe('Closed');
  });

  it('formats calendar dates in en-GB', () => {
    expect(formatDate('2026-11-02')).toBe('2 Nov 2026');
    expect(formatDate(null)).toBe('—');
  });
});

describe('formatting', () => {
  it('formats GBP prizes without unnecessary decimals', () => {
    expect(formatPrize(5000)).toBe('£5,000');
    expect(formatPrize(429.99)).toBe('£429.99');
    expect(formatPrize(null)).toBe('—');
  });

  it('describes sync freshness', () => {
    const now = new Date('2026-11-02T12:00:00.000Z');
    expect(formatRelativeTime(null, now)).toBe('Not synced yet');
    expect(formatRelativeTime(new Date('2026-11-02T11:59:55.000Z'), now)).toBe('Synced just now');
    expect(formatRelativeTime(new Date('2026-11-02T11:59:20.000Z'), now)).toBe('Synced 40s ago');
    expect(formatRelativeTime(new Date('2026-11-02T11:30:00.000Z'), now)).toBe('Synced 30 min ago');
    expect(formatRelativeTime(new Date('2026-11-02T09:00:00.000Z'), now)).toBe('Synced 3h ago');
  });

});

describe('drawDateText', () => {
  it('formats a known draw date', () => {
    expect(drawDateText('2026-12-07')).toBe('Draw 7 Dec 2026');
  });

  it('is null when the draw date is unknown', () => {
    expect(drawDateText(null)).toBeNull();
    expect(drawDateText(undefined)).toBeNull();
  });
});

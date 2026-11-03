import { describe, expect, it } from 'vitest';
import {
  daysRemaining,
  endDateLabel,
  filterCompetitions,
  formatDate,
  formatPrize,
  formatRelativeTime,
  parseLabel,
  sortCompetitions,
} from '../app/models/view';
import { makeCompetition, makeLabel } from './fixtures';

const TODAY = new Date(2026, 10, 2); // 2 November 2026, local time

const coffee = makeCompetition({
  id: 'coffee',
  title: 'Coffee for a Year',
  description: 'A monthly coffee subscription.',
  labels: [makeLabel('food-drink', 'Food & Drink', 6)],
  prizeValue: 480,
  endDate: '2026-11-04',
  trackingState: 'entered',
  firstSeenAt: '2026-10-20T00:00:00.000Z',
});

const vouchers = makeCompetition({
  id: 'vouchers',
  title: '£250 Amazon Voucher',
  description: 'Spend it on anything.',
  labels: [makeLabel('vouchers', 'Vouchers', 7)],
  prizeValue: 250,
  endDate: null,
  trackingState: 'ignored',
  firstSeenAt: '2026-10-25T00:00:00.000Z',
});

const car = makeCompetition({
  id: 'car',
  title: 'Win a Brand New Electric Car',
  description: 'A fully electric hatchback.',
  labels: [makeLabel('cars', 'Cars & Automotive', 2), makeLabel('tech', 'Tech & Gadgets', 4)],
  prizeValue: 32000,
  endDate: '2026-11-10',
  trackingState: 'neutral',
  firstSeenAt: '2026-10-22T00:00:00.000Z',
});

const items = [coffee, vouchers, car];

describe('filterCompetitions', () => {
  it('matches every search term across title, description and labels', () => {
    expect(filterCompetitions(items, { search: 'amazon voucher', label: 'all', tracking: 'all' })).toEqual([
      vouchers,
    ]);
    expect(filterCompetitions(items, { search: 'subscription', label: 'all', tracking: 'all' })).toEqual([
      coffee,
    ]);
    expect(filterCompetitions(items, { search: 'cars', label: 'all', tracking: 'all' })).toEqual([car]);
  });

  it('filters by label and tracking state', () => {
    expect(filterCompetitions(items, { search: '', label: 'food-drink', tracking: 'all' })).toEqual([coffee]);
    expect(filterCompetitions(items, { search: '', label: 'all', tracking: 'ignored' })).toEqual([vouchers]);
    expect(filterCompetitions(items, { search: '', label: 'all', tracking: 'neutral' })).toEqual([car]);
  });

  it('treats every label on a listing as matchable', () => {
    expect(filterCompetitions(items, { search: '', label: 'tech', tracking: 'all' })).toEqual([car]);
    expect(filterCompetitions(items, { search: '', label: 'cars', tracking: 'all' })).toEqual([car]);
  });

  it('returns everything when filters are empty', () => {
    expect(filterCompetitions(items, { search: '', label: 'all', tracking: 'all' })).toHaveLength(3);
    expect(filterCompetitions(items, { search: 'nothing-matches', label: 'all', tracking: 'all' })).toEqual([]);
  });
});

describe('sortCompetitions', () => {
  it('sorts by prize value with unknown prizes last', () => {
    expect(sortCompetitions(items, 'prize-value').map((item) => item.id)).toEqual(['car', 'coffee', 'vouchers']);
  });

  it('sorts by closing date with missing dates last', () => {
    expect(sortCompetitions(items, 'ending-soon').map((item) => item.id)).toEqual(['coffee', 'car', 'vouchers']);
  });

  it('sorts by newest and alphabetically without mutating the input', () => {
    expect(sortCompetitions(items, 'newest').map((item) => item.id)).toEqual(['vouchers', 'car', 'coffee']);
    expect(sortCompetitions(items, 'title').map((item) => item.id)).toEqual(['vouchers', 'coffee', 'car']);
    expect(items.map((item) => item.id)).toEqual(['coffee', 'vouchers', 'car']);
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

  it('validates label selections', () => {
    expect(parseLabel('gaming')).toBe('gaming');
    expect(parseLabel('all')).toBe('all');
    expect(parseLabel('not-a-category')).toBe('all');
  });
});

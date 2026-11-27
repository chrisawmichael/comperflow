import { describe, expect, it } from 'vitest';
import {
  daysRemaining,
  drawDateText,
  endDateLabel,
  filterCompetitions,
  formatDate,
  formatPrize,
  formatRelativeTime,
  matchesChips,
  nextChipState,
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
    expect(filterCompetitions(items, { search: 'amazon voucher', labels: new Map(), routes: new Map(), tracking: 'all' })).toEqual([
      vouchers,
    ]);
    expect(filterCompetitions(items, { search: 'subscription', labels: new Map(), routes: new Map(), tracking: 'all' })).toEqual([
      coffee,
    ]);
    expect(filterCompetitions(items, { search: 'cars', labels: new Map(), routes: new Map(), tracking: 'all' })).toEqual([car]);
  });

  it('filters by label and tracking state', () => {
    expect(filterCompetitions(items, { search: '', labels: new Map([['food-drink', 'include']]), routes: new Map(), tracking: 'all' })).toEqual([coffee]);
    expect(filterCompetitions(items, { search: '', labels: new Map(), routes: new Map(), tracking: 'ignored' })).toEqual([vouchers]);
    expect(filterCompetitions(items, { search: '', labels: new Map(), routes: new Map(), tracking: 'neutral' })).toEqual([car]);
  });

  it('treats every label on a listing as matchable', () => {
    expect(filterCompetitions(items, { search: '', labels: new Map([['tech', 'include']]), routes: new Map(), tracking: 'all' })).toEqual([car]);
    expect(filterCompetitions(items, { search: '', labels: new Map([['cars', 'include']]), routes: new Map(), tracking: 'all' })).toEqual([car]);
  });

  it('returns everything when filters are empty', () => {
    expect(filterCompetitions(items, { search: '', labels: new Map(), routes: new Map(), tracking: 'all' })).toHaveLength(3);
    expect(filterCompetitions(items, { search: 'nothing-matches', labels: new Map(), routes: new Map(), tracking: 'all' })).toEqual([]);
  });
});

describe('include / exclude chips', () => {
  it('a click cycles none, include, exclude; right-click jumps to exclude or clears it', () => {
    expect(nextChipState(undefined, 'cycle')).toBe('include');
    expect(nextChipState('include', 'cycle')).toBe('exclude');
    expect(nextChipState('exclude', 'cycle')).toBeNull();
    expect(nextChipState(undefined, 'exclude')).toBe('exclude');
    expect(nextChipState('include', 'exclude')).toBe('exclude');
    expect(nextChipState('exclude', 'exclude')).toBeNull();
  });
  it('ORs includes and lets any exclude veto', () => {
    expect(matchesChips(['cars', 'tech'], new Map())).toBe(true);
    expect(matchesChips(['cars'], new Map([['cars', 'include'], ['cash', 'include']]))).toBe(true);
    expect(matchesChips(['tech'], new Map([['cars', 'include']]))).toBe(false);
    expect(matchesChips(['cars', 'tech'], new Map([['cars', 'include'], ['tech', 'exclude']]))).toBe(false);
    expect(matchesChips([], new Map([['tech', 'exclude']]))).toBe(true);
  });
  it('filters by entry route, and an included route drops listings with no known route', () => {
    const insta = { ...car, id: 'insta', competitionType: 'instagram' };
    const form = { ...coffee, id: 'form', competitionType: 'simple-form' };
    const unknown = { ...vouchers, id: 'unknown', competitionType: null };
    const all = [insta, form, unknown];
    const only = (routes: Map<string, 'include' | 'exclude'>) =>
      filterCompetitions(all, { search: '', labels: new Map(), routes, tracking: 'all' }).map((item) => item.id);
    expect(only(new Map([['instagram', 'include']]))).toEqual(['insta']);
    expect(only(new Map([['instagram', 'exclude']]))).toEqual(['form', 'unknown']);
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

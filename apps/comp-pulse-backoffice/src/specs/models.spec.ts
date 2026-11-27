import { describe, expect, it } from 'vitest';
import {
  actionButtonStyle,
  actionLabel,
  availableActions,
  draftFromCompetition,
  formatDate,
  formatDateTime,
  formatPrize,
  overridesFromDraft,
  publishIssue,
  statusLabel,
  type ReviewDraft,
} from '../app/models/review';
import { filterQueue } from '../app/signals/queue-view';
import { makeCompetition, makeLabel } from './fixtures';

const draft: ReviewDraft = {
  title: '  Win a car  ',
  promoter: ' Acme ',
  description: ' A description ',
  url: ' https://example.com/win ',
  endDate: '2030-05-18',
  labels: ['cars'],
  prizeValue: '32,000',
  prizeDescription: ' An electric car ',
  entryQuestions: [
    { kind: 'question', question: ' What colour? ', answer: ' Blue ' },
    { kind: 'tiebreaker', question: '  ', answer: '' },
    { kind: 'tiebreaker', question: 'In 10 words', answer: '' },
  ],
};

describe('draftFromCompetition', () => {
  it('maps a competition onto editable strings', () => {
    const competition = makeCompetition({ prizeValue: 1000 });
    expect(draftFromCompetition(competition)).toEqual({
      title: 'Win a £1,000 John Lewis Gift Card',
      promoter: '',
      description: 'A four-figure gift card for the home department.',
      url: 'https://example.com/john-lewis',
      endDate: '2030-05-18',
      labels: ['vouchers'],
      prizeValue: '1000',
      prizeDescription: '£1,000 John Lewis gift card',
      entryQuestions: [],
    });
  });

  it('maps questions onto strings', () => {
    const competition = makeCompetition({
      entryQuestions: [
        { question: 'Who?', answer: null, kind: 'question' },
        { question: null, answer: 'Yes', kind: 'tiebreaker' },
      ],
    });
    expect(draftFromCompetition(competition).entryQuestions).toEqual([
      { kind: 'question', question: 'Who?', answer: '' },
      { kind: 'tiebreaker', question: '', answer: 'Yes' },
    ]);
  });

  it('maps a missing closing date to an empty string', () => {
    expect(draftFromCompetition(makeCompetition({ endDate: null })).endDate).toBe('');
  });
});

describe('overridesFromDraft', () => {
  it('trims text and converts empty values to null', () => {
    expect(overridesFromDraft(draft)).toEqual({
      title: 'Win a car',
      promoter: 'Acme',
      description: 'A description',
      url: 'https://example.com/win',
      endDate: '2030-05-18',
      labels: ['cars'],
      prizeValue: 32000,
      prizeDescription: 'An electric car',
      entryQuestions: [
        { kind: 'question', question: 'What colour?', answer: 'Blue' },
        { kind: 'tiebreaker', question: 'In 10 words', answer: null },
      ],
    });
  });

  it('omits blank required fields and nulls cleared optional ones', () => {
    const cleared = overridesFromDraft({
      ...draft,
      title: '   ',
      url: '',
      endDate: '',
      prizeValue: 'not a number',
      prizeDescription: '',
      entryQuestions: [{ kind: 'question', question: ' ', answer: '' }],
    });

    expect(cleared.title).toBeUndefined();
    expect(cleared.url).toBeUndefined();
    expect(overridesFromDraft({ ...draft, promoter: '  ' }).promoter).toBeNull();
    expect(cleared.endDate).toBeNull();
    expect(cleared.prizeValue).toBeNull();
    expect(cleared.prizeDescription).toBeNull();
    expect(cleared.entryQuestions).toEqual([]);
  });
});

describe('publishIssue', () => {
  it('accepts a complete draft', () => {
    expect(publishIssue(draft)).toBeNull();
  });

  it('blocks publishing without title, URL or a real end date', () => {
    expect(publishIssue(null)).toMatch(/select a listing/i);
    expect(publishIssue({ ...draft, title: ' ' })).toMatch(/title is required/i);
    expect(publishIssue({ ...draft, url: '' })).toMatch(/url is required/i);
    expect(publishIssue({ ...draft, endDate: '' })).toMatch(/end date is required/i);
    expect(publishIssue({ ...draft, endDate: '2030-02-30' })).toMatch(/real calendar date/i);
    expect(publishIssue({ ...draft, endDate: '18/05/2030' })).toMatch(/real calendar date/i);
  });
});

describe('review lifecycle helpers', () => {
  it('exposes only the actions valid for each status', () => {
    expect(availableActions('pending')).toEqual(['approve', 'reject']);
    expect(availableActions('live')).toEqual(['reject', 'archive']);
    expect(availableActions('rejected')).toEqual(['reopen']);
    expect(availableActions('archived')).toEqual(['approve', 'reopen']);
  });

  it('labels actions, buttons and statuses', () => {
    expect(actionLabel('approve')).toMatch(/publish/i);
    expect(actionLabel('reopen')).toMatch(/reopen/i);
    expect(actionButtonStyle('approve')).toBe('primary');
    expect(actionButtonStyle('reject')).toBe('danger');
    expect(actionButtonStyle('archive')).toBe('neutral');
    expect(statusLabel('pending')).toBe('Pending review');
    expect(statusLabel('archived')).toBe('Archived');
  });

  it('formats prizes and dates', () => {
    expect(formatPrize(1000)).toBe('£1,000');
    expect(formatPrize(null)).toBe('—');
    expect(formatDate('2030-05-18')).toBe('18 May 2030');
    expect(formatDate(null)).toBe('No closing date');
    expect(formatDateTime(null)).toBe('Never');
    expect(formatDateTime('2026-11-02T10:15:00.000Z')).toContain('Nov');
  });
});

describe('filterQueue', () => {
  const items = [
    makeCompetition({ id: 'a', title: 'Voucher giveaway' }),
    makeCompetition({ id: 'b', title: 'Car competition', labels: [makeLabel('cars', 'Cars & Automotive')] }),
  ];

  it('matches title and labels', () => {
    expect(filterQueue(items, 'competition').map((item) => item.id)).toEqual(['b']);
    expect(filterQueue(items, 'voucher').map((item) => item.id)).toEqual(['a']);
    expect(filterQueue(items, 'automotive').map((item) => item.id)).toEqual(['b']);
  });

  it('returns the original list for an empty term', () => {
    expect(filterQueue(items, '   ')).toBe(items);
  });
});

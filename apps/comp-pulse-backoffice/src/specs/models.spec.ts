import { describe, expect, it } from 'vitest';
import {
  actionButtonStyle,
  actionLabel,
  apiErrorMessage,
  availableActions,
  draftFromCompetition,
  eventLabel,
  formatDate,
  formatDateTime,
  formatPrize,
  overridesFromDraft,
  publishIssue,
  similarityLabel,
  statusLabel,
  type ReviewDraft,
} from '../app/models/review';
import { filterQueue } from '../app/signals/queue-view';
import { makeCompetition } from './fixtures';

const draft: ReviewDraft = {
  title: '  Win a car  ',
  promoter: ' Acme Ltd ',
  description: ' A description ',
  url: ' https://example.com/win ',
  endDate: '2030-05-18',
  category: 'cars',
  prizeValue: '32,000',
  prizeDescription: ' An electric car ',
  entryQuestion: 'What colour?',
  entryAnswer: ' Blue ',
};

describe('draftFromCompetition', () => {
  it('maps a competition onto editable strings', () => {
    const competition = makeCompetition({ entryQuestion: null, prizeValue: 1000 });
    expect(draftFromCompetition(competition)).toEqual({
      title: 'Win a £1,000 John Lewis Gift Card',
      promoter: 'Highstreet Rewards',
      description: 'A four-figure gift card for the home department.',
      url: 'https://example.com/john-lewis',
      endDate: '2030-05-18',
      category: 'vouchers',
      prizeValue: '1000',
      prizeDescription: '£1,000 John Lewis gift card',
      entryQuestion: '',
      entryAnswer: '',
    });
  });

  it('does not treat the rendered fallback promoter as real data', () => {
    const draft = draftFromCompetition(makeCompetition({ promoter: 'Unknown promoter', endDate: null }));
    expect(draft.promoter).toBe('');
    expect(draft.endDate).toBe('');
  });
});

describe('overridesFromDraft', () => {
  it('trims text and converts empty values to null', () => {
    expect(overridesFromDraft(draft)).toEqual({
      title: 'Win a car',
      promoter: 'Acme Ltd',
      description: 'A description',
      url: 'https://example.com/win',
      endDate: '2030-05-18',
      category: 'cars',
      prizeValue: 32000,
      prizeDescription: 'An electric car',
      entryQuestion: 'What colour?',
      entryAnswer: 'Blue',
    });
  });

  it('omits blank required fields and nulls cleared optional ones', () => {
    const cleared = overridesFromDraft({
      ...draft,
      title: '   ',
      promoter: '',
      url: '',
      endDate: '',
      prizeValue: 'not a number',
      prizeDescription: '',
      entryQuestion: '',
      entryAnswer: '',
    });

    expect(cleared.title).toBeUndefined();
    expect(cleared.promoter).toBeUndefined();
    expect(cleared.url).toBeUndefined();
    expect(cleared.endDate).toBeNull();
    expect(cleared.prizeValue).toBeNull();
    expect(cleared.prizeDescription).toBeNull();
    expect(cleared.entryQuestion).toBeNull();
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

  it('formats prizes, dates and similarities', () => {
    expect(formatPrize(1000)).toBe('£1,000');
    expect(formatPrize(null)).toBe('—');
    expect(formatDate('2030-05-18')).toBe('18 May 2030');
    expect(formatDate(null)).toBe('No closing date');
    expect(formatDateTime(null)).toBe('Never');
    expect(formatDateTime('2026-11-02T10:15:00.000Z')).toContain('Nov');
    expect(similarityLabel(null)).toBe('Exact hash match');
    expect(similarityLabel(0.934)).toBe('93% similar');
  });

  it('describes audit decisions', () => {
    expect(
      eventLabel({
        id: 1,
        sourceId: null,
        incomingUrl: 'x',
        canonicalUrl: 'x',
        tier: 3,
        decision: 'merged',
        competitionId: null,
        similarity: 0.9,
        createdAt: '2026-11-02T10:00:00.000Z',
      }),
    ).toBe('merged · tier 3');
  });
});

describe('apiErrorMessage', () => {
  it('prefers the nested API error message', () => {
    expect(apiErrorMessage({ error: { error: { message: 'An end date is required' } } })).toBe(
      'An end date is required',
    );
  });

  it('falls back to the transport message and then a generic message', () => {
    expect(apiErrorMessage({ message: 'Http failure response' })).toBe('Http failure response');
    expect(apiErrorMessage(null)).toMatch(/request failed/i);
  });
});

describe('filterQueue', () => {
  const items = [
    makeCompetition({ id: 'a', title: 'Voucher giveaway', promoter: 'Acme' }),
    makeCompetition({ id: 'b', title: 'Car competition', promoter: 'Trailblazer', category: 'cars' }),
  ];

  it('matches title, promoter and category', () => {
    expect(filterQueue(items, 'trailblazer').map((item) => item.id)).toEqual(['b']);
    expect(filterQueue(items, 'voucher').map((item) => item.id)).toEqual(['a']);
    expect(filterQueue(items, 'cars').map((item) => item.id)).toEqual(['b']);
  });

  it('returns the original list for an empty term', () => {
    expect(filterQueue(items, '   ')).toBe(items);
  });
});

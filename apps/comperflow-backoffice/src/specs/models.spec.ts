import { describe, expect, it } from 'vitest';
import {
  actionButtonStyle,
  actionLabel,
  applyFinding,
  availableActions,
  channelOrigin,
  detailIssue,
  draftFromCompetition,
  formatDate,
  formatDateTime,
  formatLabels,
  formatPrize,
  moreDetailsCount,
  overridesFromDraft,
  publishIssue,
  statusLabel,
  termsRows,
  TERMS_FIELDS,
  type ReviewDraft,
} from '../app/models/review';
import { filterQueue } from '../app/signals/queue-view';
import type { CompetitionChannel, TermsFindings } from '@comperflow/shared-models';
import { makeCompetition, makeLabel } from './fixtures';

const draft: ReviewDraft = {
  title: '  Win a car  ',
  promoter: ' Acme ',
  description: ' A description ',
  url: ' https://example.com/win ',
  termsUrl: ' https://example.com/terms ',
  competitionType: 'gleam',
  entryFrequency: 'daily',
  startDate: '2030-05-01',
  endDate: '2030-05-18',
  drawDate: '2030-05-25',
  winnersCount: '3',
  minAge: '18',
  eligibility: ' UK residents ',
  purchaseRequired: 'no',
  accountRequired: 'yes',
  entryRequirements: ' Follow us \n\n Share the post ',
  labels: ['cars'],
  prizeValue: '32,000',
  prizeDescription: ' An electric car ',
  suggestedLabel: '',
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
      termsUrl: '',
      competitionType: '',
      entryFrequency: 'one-off',
      startDate: '',
      endDate: '2030-05-18',
      drawDate: '',
      winnersCount: '',
      minAge: '',
      eligibility: '',
      purchaseRequired: '',
      accountRequired: '',
      entryRequirements: '',
      labels: ['vouchers'],
      prizeValue: '1000',
      prizeDescription: '£1,000 John Lewis gift card',
      suggestedLabel: '',
      entryQuestions: [],
    });
  });
  it('maps a suggested label, and none to an empty string', () => {
    expect(draftFromCompetition(makeCompetition({ suggestedLabel: 'Beauty' })).suggestedLabel).toBe('Beauty');
    expect(draftFromCompetition(makeCompetition({ suggestedLabel: null })).suggestedLabel).toBe('');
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
  it('sends the trimmed suggested label only while the draft carries other', () => {
    const withOther = { ...draft, labels: ['other' as const], suggestedLabel: ' Beauty ' };
    expect(overridesFromDraft(withOther).suggestedLabel).toBe('Beauty');
    expect(overridesFromDraft({ ...withOther, suggestedLabel: '  ' }).suggestedLabel).toBeNull();
    expect(overridesFromDraft({ ...withOther, labels: ['cars'] }).suggestedLabel).toBeNull();
  });
  it('trims text and converts empty values to null', () => {
    expect(overridesFromDraft(draft)).toEqual({
      title: 'Win a car',
      promoter: 'Acme',
      description: 'A description',
      url: 'https://example.com/win',
      termsUrl: 'https://example.com/terms',
      competitionType: 'gleam',
      entryFrequency: 'daily',
      startDate: '2030-05-01',
      endDate: '2030-05-18',
      drawDate: '2030-05-25',
      winnersCount: 3,
      minAge: 18,
      eligibility: 'UK residents',
      purchaseRequired: false,
      accountRequired: true,
      entryRequirements: ['Follow us', 'Share the post'],
      labels: ['cars'],
      prizeValue: 32000,
      prizeDescription: 'An electric car',
      suggestedLabel: null,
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

describe('draft round trip', () => {
  it('carries every editable field from draft to overrides and back to the same draft', () => {
    const competition = makeCompetition({
      promoter: 'Acme',
      termsUrl: 'https://example.com/terms',
      competitionType: 'gleam',
      entryFrequency: 'weekly',
      startDate: '2030-05-01',
      drawDate: '2030-05-25',
      winnersCount: 3,
      minAge: 18,
      eligibility: 'UK residents',
      purchaseRequired: false,
      accountRequired: true,
      entryRequirements: ['Follow us', 'Share the post'],
    });
    const first = draftFromCompetition(competition);
    const overrides = overridesFromDraft(first);
    const second = draftFromCompetition({
      ...competition,
      termsUrl: overrides.termsUrl,
      competitionType: overrides.competitionType,
      entryFrequency: overrides.entryFrequency ?? null,
      startDate: overrides.startDate,
      endDate: overrides.endDate ?? null,
      drawDate: overrides.drawDate,
      winnersCount: overrides.winnersCount,
      minAge: overrides.minAge,
      eligibility: overrides.eligibility,
      purchaseRequired: overrides.purchaseRequired,
      accountRequired: overrides.accountRequired,
      entryRequirements: overrides.entryRequirements,
    });
    expect(second).toEqual(first);
    expect(first.purchaseRequired).toBe('no');
    expect(first.accountRequired).toBe('yes');
  });
  it('sends null for cleared fields and ignores an unknown type or frequency', () => {
    const overrides = overridesFromDraft({
      ...draft,
      termsUrl: '',
      competitionType: 'nonsense',
      entryFrequency: '',
      startDate: '',
      drawDate: '',
      winnersCount: '',
      minAge: '',
      eligibility: '',
      purchaseRequired: '',
      accountRequired: '',
      entryRequirements: '',
    });
    expect(overrides).toMatchObject({
      termsUrl: null,
      competitionType: null,
      entryFrequency: null,
      startDate: null,
      drawDate: null,
      winnersCount: null,
      minAge: null,
      eligibility: null,
      purchaseRequired: null,
      accountRequired: null,
      entryRequirements: [],
    });
  });
});
describe('moreDetailsCount', () => {
  const empty: ReviewDraft = {
    ...draft,
    startDate: '',
    drawDate: '',
    winnersCount: '',
    minAge: '',
    eligibility: '',
    purchaseRequired: '',
    accountRequired: '',
    entryRequirements: '',
  };
  it('counts the filled fields, treating "no" as filled', () => {
    expect(moreDetailsCount(empty)).toBe(0);
    expect(moreDetailsCount({ ...empty, winnersCount: '2', minAge: '18', eligibility: ' ' })).toBe(2);
    expect(moreDetailsCount({ ...empty, purchaseRequired: 'no' })).toBe(1);
    expect(moreDetailsCount({ ...empty, startDate: '2030-05-01', drawDate: '2030-05-25' })).toBe(2);
    expect(moreDetailsCount(draft)).toBe(7);
  });
  it('does not count entry requirements, which are a main field', () => {
    expect(moreDetailsCount({ ...empty, entryRequirements: 'Follow us\nShare the post' })).toBe(0);
  });
});
describe('detailIssue', () => {
  it('accepts a valid draft and an empty one', () => {
    expect(detailIssue(draft)).toBeNull();
    expect(detailIssue(null)).toBeNull();
  });
  it('blocks invalid dates and numbers', () => {
    expect(detailIssue({ ...draft, startDate: '2030-13-01' })).toMatch(/start date/i);
    expect(detailIssue({ ...draft, drawDate: '25/05/2030' })).toMatch(/draw date/i);
    expect(detailIssue({ ...draft, endDate: '2030-02-30' })).toMatch(/end date/i);
    expect(detailIssue({ ...draft, winnersCount: '0' })).toMatch(/winners/i);
    expect(detailIssue({ ...draft, winnersCount: '1.5' })).toMatch(/winners/i);
    expect(detailIssue({ ...draft, winnersCount: '100001' })).toMatch(/winners/i);
    expect(detailIssue({ ...draft, minAge: 'abc' })).toMatch(/minimum age/i);
    expect(detailIssue({ ...draft, minAge: '121' })).toMatch(/minimum age/i);
  });
  it('blocks too many or too long entry requirements', () => {
    expect(detailIssue({ ...draft, entryRequirements: Array(9).fill('x').join('\n') })).toMatch(/at most 8/i);
    expect(detailIssue({ ...draft, entryRequirements: 'x'.repeat(121) })).toMatch(/120/);
  });
  it('is part of publishIssue, which needs only a title and URL', () => {
    expect(publishIssue({ ...draft, drawDate: 'soon' })).toMatch(/draw date/i);
    const minimal: ReviewDraft = {
      ...draft,
      termsUrl: '',
      competitionType: '',
      entryFrequency: '',
      startDate: '',
      drawDate: '',
      winnersCount: '',
      minAge: '',
      eligibility: '',
      purchaseRequired: '',
      accountRequired: '',
      entryRequirements: '',
    };
    expect(publishIssue(minimal)).toBeNull();
  });
});
describe('channelOrigin', () => {
  const channel: CompetitionChannel = {
    id: 'c',
    url: 'https://example.com',
    canonicalUrl: 'https://example.com',
    source: 'feed',
    discoveredAt: '2026-11-01T09:00:00.000Z',
    mergeTier: null,
    mergeSimilarity: null,
  };
  it('words the original and each merge reason', () => {
    expect(channelOrigin(channel)).toBe('Original');
    expect(channelOrigin({ ...channel, mergeTier: 2 })).toBe('Merged · same promoter, closing date and similar title');
    expect(channelOrigin({ ...channel, mergeTier: 3, mergeSimilarity: 0.9136 })).toBe('Merged · similar title (91%)');
    expect(channelOrigin({ ...channel, mergeTier: 3 })).toBe('Merged · similar title');
  });
});
describe('terms findings', () => {
  const none: TermsFindings = {
    endDate: null,
    drawDate: null,
    startDate: null,
    winnersCount: null,
    minAge: null,
    eligibility: null,
    purchaseRequired: null,
    accountRequired: null,
    entryRequirements: [],
    entryFrequency: null,
    prizeValue: null,
    promoter: null,
  };
  const current = draftFromCompetition(makeCompetition({ endDate: null, prizeValue: 1000, promoter: 'Acme' }));
  it('lists only fields where the terms differ from the draft', () => {
    expect(termsRows(none, current)).toEqual([]);
    const findings: TermsFindings = {
      ...none,
      endDate: '2030-06-30',
      prizeValue: 1000,
      promoter: 'Acme',
      purchaseRequired: false,
      entryFrequency: 'daily',
      entryRequirements: ['Follow us'],
    };
    expect(termsRows(findings, current)).toEqual([
      { field: 'endDate', label: 'Closing date', current: 'Not set', suggested: '30 Jun 2030' },
      { field: 'purchaseRequired', label: 'Purchase required', current: 'Not set', suggested: 'No' },
      { field: 'entryRequirements', label: 'Entry requirements', current: 'Not set', suggested: 'Follow us' },
      { field: 'entryFrequency', label: 'Entry frequency', current: 'One-off', suggested: 'Daily' },
    ]);
  });
  it('applies one finding without touching the other fields or the input', () => {
    const findings: TermsFindings = { ...none, endDate: '2030-06-30', minAge: 18 };
    const applied = applyFinding(current, 'endDate', findings);
    expect(applied).toEqual({ ...current, endDate: '2030-06-30' });
    expect(current.endDate).toBe('');
    expect(applyFinding(current, 'drawDate', findings)).toBe(current);
  });
  it('accept-all is applying every row, and yields no rows afterwards', () => {
    const findings: TermsFindings = { ...none, endDate: '2030-06-30', minAge: 18, accountRequired: true };
    const all = termsRows(findings, current).reduce((next, row) => applyFinding(next, row.field, findings), current);
    expect(all).toEqual({ ...current, endDate: '2030-06-30', minAge: '18', accountRequired: 'yes' });
    expect(termsRows(findings, all)).toEqual([]);
    expect(TERMS_FIELDS).toHaveLength(12);
  });
});
describe('publishIssue', () => {
  it('accepts a complete draft', () => {
    expect(publishIssue(draft)).toBeNull();
  });

  it('blocks publishing without title or URL, and a malformed end date, but not a missing one', () => {
    expect(publishIssue(null)).toMatch(/select a listing/i);
    expect(publishIssue({ ...draft, title: ' ' })).toMatch(/title is required/i);
    expect(publishIssue({ ...draft, url: '' })).toMatch(/url is required/i);
    expect(publishIssue({ ...draft, endDate: '' })).toBeNull();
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

  it('formats the queue labels as one comma-separated line', () => {
    expect(
      formatLabels([makeLabel('vouchers', 'Vouchers & Gift Cards'), makeLabel('tech', 'Tech & Gadgets')]),
    ).toBe('Vouchers & Gift Cards, Tech & Gadgets');
    expect(formatLabels([])).toBe('');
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

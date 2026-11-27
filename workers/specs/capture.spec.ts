import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PAGE_ANALYSIS_SCHEMA, buildPageAnalysisPrompt, capturePage, cleanListingTitle, parsePageAnalysis } from '../src/capture';
import { parseDraftExtras } from '../src/draft-fields';
import { BOOM_RADIO_PAGE, BOOM_RADIO_QUESTIONS, BOOM_RADIO_REPLY } from './fixtures/boom-radio';
import { FORUM_ANSWER_GLEAM_URL, FORUM_ANSWER_LINES, forumAnswerPage } from './fixtures/forum-answer-post';

const page = { url: 'https://acme.example/win', title: 'Win a car', text: 'Win a car with Acme.' };

function reply(item: Record<string, unknown>): string {
  return JSON.stringify({
    pageType: 'competition',
    reason: 'entry page',
    forum: null,
    competitions: [
      {
        title: 'Win a car',
        promoter: 'Acme',
        description: 'A car giveaway.',
        url: 'https://acme.example/win',
        endDate: '2099-12-31',
        labels: ['cars'],
        entryFrequency: 'daily',
        prizeValue: 20000,
        prizeDescription: 'A new car',
        entryQuestions: [],
        ...item,
      },
    ],
  });
}

describe('capture quiz questions', () => {
  it('keeps a question the page asks even when the answer is not stated', () => {
    const parsed = parsePageAnalysis(
      reply({ entryQuestions: [{ question: 'Which city is the capital of France?', answer: null, kind: 'question' }] }),
      page,
    );
    assert.deepEqual(parsed.competitions[0].entryQuestions, [
      { question: 'Which city is the capital of France?', answer: null, kind: 'question' },
    ]);
  });
  it('keeps an answer that has no question', () => {
    const parsed = parsePageAnalysis(
      reply({ entryQuestions: [{ question: null, answer: 'CEWE PHOTOBOOK', kind: 'question' }] }),
      page,
    );
    assert.deepEqual(parsed.competitions[0].entryQuestions, [{ question: null, answer: 'CEWE PHOTOBOOK', kind: 'question' }]);
  });
  it('moves an "Answer: X" line out of the question field', () => {
    const parsed = parsePageAnalysis(
      reply({ entryQuestions: [{ question: 'Answer: CEWE PHOTOBOOK', answer: null, kind: 'question' }] }),
      page,
    );
    assert.deepEqual(parsed.competitions[0].entryQuestions, [{ question: null, answer: 'CEWE PHOTOBOOK', kind: 'question' }]);
  });
  it('keeps a tie-breaker kind and reads an unknown kind as a question', () => {
    const parsed = parsePageAnalysis(
      reply({
        entryQuestions: [
          { question: 'Finish the sentence: I love this prize because...', answer: null, kind: 'tiebreaker' },
          { question: 'Odd one?', answer: 'x', kind: 'mystery' },
        ],
      }),
      page,
    );
    assert.deepEqual(
      parsed.competitions[0].entryQuestions.map((item) => item.kind),
      ['tiebreaker', 'question'],
    );
  });
  it('caps the list at 10 and drops repeated questions and empty items', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ question: `Question ${String.fromCharCode(97 + i)}?`, answer: null, kind: 'question' }));
    const parsed = parsePageAnalysis(
      reply({
        entryQuestions: [{ question: 'Question a', answer: null, kind: 'question' }, { question: ' ', answer: null, kind: 'question' }, 'junk', ...many],
      }),
      page,
    );
    const list = parsed.competitions[0].entryQuestions;
    assert.equal(list.length, 10);
    assert.equal(list[0].question, 'Question a');
    assert.equal(list[1].question, 'Question b?');
  });
  it('ignores a list that is not an array', () => {
    const parsed = parsePageAnalysis(reply({ entryQuestions: 'What is 2+2?' }), page);
    assert.deepEqual(parsed.competitions[0].entryQuestions, []);
  });
  it('tells the model how to capture questions without requiring a stated answer', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /entryQuestions lists every quiz or skill question/);
    assert.match(prompt, /infer it from the cues/);
    assert.match(prompt, /answer without the question/);
    assert.match(prompt, /emojis or ticks beside one option/);
    assert.match(prompt, /Options: Yes \/ No/);
    assert.match(prompt, /\*\*bold\*\* is bold text/);
    assert.doesNotMatch(prompt, /only when the page states the question and its answer/);
    assert.doesNotMatch(prompt, /entryQuestion\b|entryAnswer/);
  });
  it('names page controls as non-data and asks for tie-breaker kind', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /"Entered", "Skipped", "Next" or "Submit", are page controls/);
    assert.match(prompt, /never put them in entryQuestions/);
    assert.match(prompt, /kind is "tiebreaker"/);
  });
});
describe('capture of a multi-question page (Boom Radio)', () => {
  it('parses all four pairs in order with the wording intact', () => {
    const parsed = parsePageAnalysis(BOOM_RADIO_REPLY, BOOM_RADIO_PAGE);
    const list = parsed.competitions[0].entryQuestions;
    assert.deepEqual(list, BOOM_RADIO_QUESTIONS);
    assert.deepEqual(
      list.map((item) => item.answer),
      ['Lulu', 'Edward Heath', 'City to City', 'PG Tips'],
    );
    assert.ok(list[1].question?.startsWith('Which Prime Minister followed Harold Wilson in 1970 Options'));
    assert.doesNotMatch(list[1].question ?? '', /1970\?/);
  });
  it('shows the model the page controls and the prompt that excludes them', () => {
    const prompt = buildPageAnalysisPrompt(BOOM_RADIO_PAGE);
    assert.match(prompt, /Entered\nSkipped/);
    assert.match(prompt, /are page controls/);
  });
  it('sends the full list to fillGaps on a second capture', async () => {
    let sent: readonly unknown[] = [];
    const result = await capturePage(BOOM_RADIO_PAGE, {
      llm: { complete: async () => BOOM_RADIO_REPLY, embed: async () => [] } as never,
      ingest: (async () => ({
        competitionId: 'boom-1',
        decision: 'duplicate',
        tier: 1,
        similarity: null,
        channelAppended: false,
        competition: null,
      })) as never,
      fillGaps: async ({ draft }) => {
        sent = draft.entryQuestions;
        return { filled: ['entryQuestions'] };
      },
    });
    assert.deepEqual(sent, BOOM_RADIO_QUESTIONS);
    assert.deepEqual(result.captured[0].filled, ['entryQuestions']);
  });
});
describe('capture draft details', () => {
  it('carries the extra fields through parsePageAnalysis', () => {
    const parsed = parsePageAnalysis(
      reply({
        competitionType: 'Instagram',
        startDate: '2099-01-01',
        winnersCount: 2,
        minAge: 18,
        eligibility: ' UK residents only ',
        purchaseRequired: false,
        accountRequired: true,
        entryRequirements: ['Follow @acme', 'Follow @acme', ''],
        termsUrl: 'https://acme.example/terms',
      }),
      page,
    );
    const draft = parsed.competitions[0];
    assert.equal(draft.promoter, 'Acme');
    assert.equal(draft.competitionType, 'instagram');
    assert.equal(draft.startDate, '2099-01-01');
    assert.equal(draft.winnersCount, 2);
    assert.equal(draft.minAge, 18);
    assert.equal(draft.eligibility, 'UK residents only');
    assert.equal(draft.purchaseRequired, false);
    assert.equal(draft.accountRequired, true);
    assert.deepEqual(draft.entryRequirements, ['Follow @acme']);
    assert.equal(draft.termsUrl, 'https://acme.example/terms');
  });

  it('turns unknown or malformed values into null instead of coercing', () => {
    const extras = parseDraftExtras({
      competitionType: 'carrier-pigeon',
      startDate: 'soon',
      winnersCount: 0,
      minAge: '18',
      purchaseRequired: 'yes',
      entryRequirements: 'follow us',
      termsUrl: 'javascript:alert(1)',
    });
    assert.equal(extras.competitionType, null);
    assert.equal(extras.startDate, null);
    assert.equal(extras.winnersCount, null);
    assert.equal(extras.minAge, null);
    assert.equal(extras.purchaseRequired, null);
    assert.deepEqual(extras.entryRequirements, []);
    assert.equal(extras.termsUrl, null);
  });

  it('asks the model for every extra field', () => {
    const item = (PAGE_ANALYSIS_SCHEMA as any).properties.competitions.items;
    for (const key of ['promoter', 'competitionType', 'startDate', 'minAge', 'purchaseRequired', 'entryRequirements', 'termsUrl', 'entryQuestions']) {
      assert.ok(item.properties[key], `schema missing ${key}`);
      assert.ok(item.required.includes(key), `${key} not required`);
    }
    assert.match(buildPageAnalysisPrompt(page), /competitionType: how people enter/);
  });
});

describe('capture gap filling', () => {
  const llm = {
    complete: async () =>
      reply({ entryQuestions: [{ question: 'Which city is the capital of France?', answer: 'Paris', kind: 'question' }] }),
    embed: async () => [],
  };
  const ingest = (decision: 'inserted' | 'duplicate') => async () => ({
    competitionId: 'id-1',
    decision,
    tier: decision === 'duplicate' ? (1 as const) : null,
    similarity: null,
    channelAppended: false,
    competition: null,
  });

  it('fills gaps on an existing listing and reports what was filled', async () => {
    const calls: string[] = [];
    const result = await capturePage(page, {
      llm: llm as never,
      ingest: ingest('duplicate') as never,
      fillGaps: async ({ competitionId }) => {
        calls.push(competitionId);
        return { filled: ['entryQuestions'] };
      },
    });
    assert.deepEqual(calls, ['id-1']);
    assert.deepEqual(result.captured[0].filled, ['entryQuestions']);
  });

  it('does not fill gaps on a new listing, and survives a fill failure', async () => {
    let called = false;
    const created = await capturePage(page, {
      llm: llm as never,
      ingest: ingest('inserted') as never,
      fillGaps: async () => {
        called = true;
        return { filled: [] };
      },
    });
    assert.equal(called, false);
    assert.deepEqual(created.captured[0].filled, []);

    const warnings: string[] = [];
    const failed = await capturePage(page, {
      llm: llm as never,
      ingest: ingest('duplicate') as never,
      fillGaps: async () => {
        throw new Error('boom');
      },
      onWarning: (message) => warnings.push(message),
    });
    assert.equal(failed.captured.length, 1);
    assert.deepEqual(failed.captured[0].filled, []);
    assert.match(warnings[0], /boom/);
  });
});

describe('listing titles from forum threads', () => {
  it('strips end-date prefixes and entry tags', () => {
    assert.equal(
      cleanListingTitle('E: 21/12 (MD) Win an air up® Pro 3 their most advanced bottle yet'),
      'Win an air up® Pro 3 their most advanced bottle yet',
    );
    assert.equal(cleanListingTitle('E: 03/11 (Daily) Win a Nintendo Switch 2 Bundle'), 'Win a Nintendo Switch 2 Bundle');
    assert.equal(cleanListingTitle('Win a Dyson Airwrap (Weekly)'), 'Win a Dyson Airwrap');
    assert.equal(cleanListingTitle('ENDS 5/1/2026 - [D] Win a holiday'), 'Win a holiday');
    assert.equal(cleanListingTitle('Win 12 ornaments worth over £200 (IG/FB)'), 'Win 12 ornaments worth over £200');
  });

  it('leaves ordinary titles and meaningful brackets alone', () => {
    assert.equal(cleanListingTitle('Win a £500 Tesco voucher'), 'Win a £500 Tesco voucher');
    assert.equal(cleanListingTitle('Win a Mini Cooper (Electric)'), 'Win a Mini Cooper (Electric)');
    assert.equal(cleanListingTitle('E: 21/12'), 'E: 21/12');
    // The platform the capture adds for a per-route listing must survive.
    assert.equal(cleanListingTitle('Win 12 ornaments (Instagram)'), 'Win 12 ornaments (Instagram)');
  });

  it('applies the clean-up when parsing and tells the model not to reveal the forum', () => {
    const parsed = parsePageAnalysis(reply({ title: 'E: 21/12 (MD) Win a car' }), page);
    assert.equal(parsed.competitions[0].title, 'Win a car');
    assert.match(buildPageAnalysisPrompt(page), /reveal that the competition was found on a forum/);
  });
});

describe('one listing per entry route', () => {
  it('tells the model to return one item per route with its own type and a platform title', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /Return one item per entry route/);
    assert.match(prompt, /without a year, use the next time that date occurs/);
    assert.match(prompt, /\(Instagram\)/);
  });
});
describe('forum post that states only the answer', () => {
  /** What the model returned for the plain "Answer- ..." post: the listing but no entry. */
  function forumReply(entryQuestions: unknown[]): string {
    return JSON.stringify({
      pageType: 'forum',
      reason: 'forum thread',
      forum: { name: 'MoneySavingExpert', slug: 'moneysavingexpert' },
      competitions: [
        {
          title: 'Win a Bates saddle of your choice',
          promoter: 'Bates',
          description: 'A saddle giveaway.',
          url: FORUM_ANSWER_GLEAM_URL,
          endDate: '2026-12-01',
          labels: ['other'],
          entryFrequency: 'once',
          prizeValue: null,
          prizeDescription: 'A Bates saddle',
          entryQuestions,
        },
      ],
    });
  }
  const expected = [{ question: null, answer: 'All of the above', kind: 'question' }];
  for (const [name, line] of Object.entries(FORUM_ANSWER_LINES)) {
    it(`stores the answer when the model returns no entry (${name})`, () => {
      const parsed = parsePageAnalysis(forumReply([]), forumAnswerPage(line));
      assert.deepEqual(parsed.competitions[0].entryQuestions, expected);
    });
  }
  it('keeps the model answer and does not add a second one', () => {
    const parsed = parsePageAnalysis(forumReply(expected), forumAnswerPage(FORUM_ANSWER_LINES['plain']));
    assert.deepEqual(parsed.competitions[0].entryQuestions, expected);
  });
  it('removes a bold answer the model copied into the question', () => {
    const copied = [{ question: 'All of the above', answer: 'All of the above', kind: 'question' }];
    const parsed = parsePageAnalysis(forumReply(copied), forumAnswerPage(FORUM_ANSWER_LINES['bold']));
    assert.deepEqual(parsed.competitions[0].entryQuestions, expected);
  });
  it('moves a bold "**Answers- X**" label out of the question', () => {
    const parsed = parsePageAnalysis(
      forumReply([{ question: '**Answer- All of the above**', answer: null, kind: 'question' }]),
      forumAnswerPage(FORUM_ANSWER_LINES['bold']),
    );
    assert.deepEqual(parsed.competitions[0].entryQuestions, expected);
  });
  it('adds nothing when the page states two different answers', () => {
    const page = forumAnswerPage('Answer- Yes\nAnswer: No');
    assert.deepEqual(parsePageAnalysis(forumReply([]), page).competitions[0].entryQuestions, []);
  });
  it('adds nothing when the thread has several listings', () => {
    const two = JSON.parse(forumReply([])) as { competitions: Record<string, unknown>[] };
    two.competitions.push({ ...two.competitions[0], url: 'https://gleam.io/giveaways/other' });
    const parsed = parsePageAnalysis(JSON.stringify(two), forumAnswerPage(FORUM_ANSWER_LINES['plain']));
    assert.equal(parsed.competitions.length, 2);
    assert.deepEqual(parsed.competitions.map((c) => c.entryQuestions), [[], []]);
  });
  it('tells the model how posters write an answer without the question', () => {
    const prompt = buildPageAnalysisPrompt(forumAnswerPage(FORUM_ANSWER_LINES['plain']));
    assert.match(prompt, /Answer- X/);
    assert.match(prompt, /Do not return \[\] when the post states an answer/);
  });
});

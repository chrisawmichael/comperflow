import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  PAGE_ANALYSIS_SCHEMA,
  CAPTURE_MAX_TOKENS,
  CAPTURE_TIMEOUT_MS,
  TRUNCATED_REPLY_MESSAGE,
  analysePage,
  buildPageAnalysisPrompt,
  captureWarnings,
  capturePage,
  cleanListingTitle,
  MAX_ENTRY_TITLE_READS,
  enrichDraftFromTerms,
  namedOnPage,
  parsePageAnalysis,
  parseSuggestedLabel,
  resolveCaptureMaxTokens,
  resolveCaptureTimeoutMs,
  useEntryPageTitles,
} from '../src/capture';
import { LlmTruncatedError } from '../src/llm-types';
import { DraftQueuedError } from '../src/outbox-flusher';
import { parseDraftExtras } from '../src/draft-fields';
import { BOOM_RADIO_PAGE, BOOM_RADIO_QUESTIONS, BOOM_RADIO_REPLY } from './fixtures/boom-radio';
import { FORUM_ANSWER_GLEAM_URL, FORUM_ANSWER_LINES, forumAnswerPage } from './fixtures/forum-answer-post';
import { SECRET_ESCAPES_URL, secretEscapesPage } from './fixtures/secret-escapes-form';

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
    assert.match(prompt, /Options: Red \/ Blue \/ Green/);
    assert.match(prompt, /\*\*bold\*\* is bold text/);
    assert.doesNotMatch(prompt, /only when the page states the question and its answer/);
    assert.doesNotMatch(prompt, /entryQuestion\b|entryAnswer/);
  });
  it('names page controls as non-data and asks for tie-breaker kind', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /"Entered", "Skipped", "Next" or "Submit", are page controls/);
    assert.match(prompt, /never put them in entryQuestions/);
    assert.match(prompt, /"tiebreaker" only when the page asks for a deciding sentence/);
  });
});
describe('capture crossword answers', () => {
  const across = ['06. POMPADOUR', '08. CHORE', '10. BLOC'];
  const down = ['01. JOULE', '02. SPECIALISE', '03. CURSORY'];
  const crosswordText = (address: string, subject: string): string =>
    ['ACROSS', ...across, 'DOWN', ...down, `Enter by email to **${address}** putting ${subject} in the subject line.`].join('\n');
  const forumReply = (items: Record<string, unknown>[]): string =>
    JSON.stringify({ pageType: 'forum', reason: 'thread', forum: { name: 'MSE', slug: 'mse' }, competitions: items });
  const item = (url: string, title = 'Win theatre tokens'): Record<string, unknown> => ({
    title,
    promoter: 'Radio Times',
    description: 'Win £100 of theatre tokens.',
    url,
    endDate: null,
    labels: ['tickets'],
    entryFrequency: 'one-off',
    prizeValue: 100,
    prizeDescription: 'Theatre tokens',
    suggestedLabel: null,
    entryQuestions: [],
  });

  it('does not ask the model to write crossword answers', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.doesNotMatch(prompt, /Crossword exception/);
    assert.match(prompt, /at most 240 characters/);
  });

  it('appends every across and down answer to the description in page order', () => {
    const text = crosswordText('crossword@radiotimes.com', 'CROSSWORD WEEK 49');
    const parsed = parsePageAnalysis(
      forumReply([item('mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049')]),
      { url: 'https://forum.example/t', title: 'Xword', text },
    );
    assert.equal(
      parsed.competitions[0].description,
      'Win £100 of theatre tokens.\n\nAcross\n6 POMPADOUR\n8 CHORE\n10 BLOC\n\nDown\n1 JOULE\n2 SPECIALISE\n3 CURSORY',
    );
  });

  it('reads lists that are separated by blank lines, as the extension captures them', () => {
    const text = 'Intro\n\nACROSS\n\n06. POMPADOUR\n08. CHORE\n\nDOWN\n\n01. JOULE\n02. SPECIALISE\n\nEmail crossword@radiotimes.com with CROSSWORD WEEK 49.';
    const parsed = parsePageAnalysis(
      forumReply([item('mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049')]),
      { url: 'https://forum.example/t', title: 'Xword', text },
    );
    assert.match(parsed.competitions[0].description, /\n\nAcross\n6 POMPADOUR\n8 CHORE\n\nDown\n1 JOULE\n2 SPECIALISE$/);
  });

  it('still caps the model sentence at 240 characters', () => {
    const parsed = parsePageAnalysis(reply({ description: 'x'.repeat(2000) }), page);
    assert.equal(parsed.competitions[0].description.length, 240);
  });

  it('attaches each crossword only to the competition whose email address follows it', () => {
    const text = [
      crosswordText('crossword@radiotimes.com', 'CROSSWORD WEEK 49'),
      'A different post',
      'ACROSS',
      '01. ALPHA',
      '02. BETA',
      'DOWN',
      '03. GAMMA',
      '04. DELTA',
      'Email puzzles@other.example with PUZZLE 7 as the subject.',
    ].join('\n');
    const parsed = parsePageAnalysis(
      forumReply([
        item('mailto:puzzles@other.example?subject=PUZZLE%207', 'Win a puzzle book'),
        item('mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049'),
      ]),
      { url: 'https://forum.example/t', title: 'Xwords', text },
    );
    const [puzzles, radioTimes] = parsed.competitions;
    assert.match(puzzles.description, /Across\n1 ALPHA\n2 BETA\n\nDown\n3 GAMMA\n4 DELTA/);
    assert.doesNotMatch(puzzles.description, /POMPADOUR/);
    assert.match(radioTimes.description, /Across\n6 POMPADOUR/);
    assert.doesNotMatch(radioTimes.description, /ALPHA/);
  });

  it('uses the subject to choose between listings that share an email address', () => {
    const text = crosswordText('crossword@radiotimes.com', 'CROSSWORD WEEK 50');
    const parsed = parsePageAnalysis(
      forumReply([
        item('mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049', 'Week 49'),
        item('mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2050', 'Week 50'),
      ]),
      { url: 'https://forum.example/t', title: 'Xwords', text },
    );
    assert.doesNotMatch(parsed.competitions[0].description, /POMPADOUR/);
    assert.match(parsed.competitions[1].description, /POMPADOUR/);
  });

  it('leaves a crossword unattached when no competition on a multi-listing page claims it', () => {
    const text = crosswordText('crossword@radiotimes.com', 'CROSSWORD WEEK 49');
    const parsed = parsePageAnalysis(
      forumReply([item('https://a.example/win', 'Win A'), item('https://b.example/win', 'Win B')]),
      { url: 'https://forum.example/t', title: 'Xwords', text },
    );
    assert.ok(parsed.competitions.every((c) => !c.description.includes('POMPADOUR')));
  });

  it('cuts an over-long answer list at a whole answer and reports it', () => {
    const entries = Array.from({ length: 99 }, (_, i) => `${String(i + 1).padStart(2, '0')}. LONGSOLUTION${i}`);
    const text = ['ACROSS', ...entries, 'DOWN', '01. ONE', '02. TWO'].join('\n');
    const parsed = parsePageAnalysis(reply({}), { ...page, text });
    const description = parsed.competitions[0].description;
    assert.ok(description.length <= 1200);
    assert.match(description, /\n\d+ LONGSOLUTION\d+$/);
    assert.equal(parsed.answersTruncated, 1);
    assert.match(captureWarnings(page, parsed, 5).join(' '), /crossword answers/);
  });
});

describe('capture drops example questions copied from the prompt', () => {
  const copied = [
    { question: 'Which colour is the car? Options: Red / Blue / Green', answer: null, kind: 'question' },
    { question: 'Which planet is closest to the Sun?', answer: null, kind: 'question' },
  ];

  it('removes example questions that are not on the page', () => {
    const parsed = parsePageAnalysis(reply({ entryQuestions: copied }), page);
    assert.deepEqual(parsed.competitions[0].entryQuestions, []);
  });

  it('keeps an example question the page really asks', () => {
    const asking = { ...page, text: 'Question: Which planet is closest to the Sun? Mercury, Venus or Mars.' };
    const parsed = parsePageAnalysis(reply({ entryQuestions: copied }), asking);
    assert.deepEqual(
      parsed.competitions[0].entryQuestions.map((q) => q.question),
      ['Which planet is closest to the Sun?'],
    );
  });

  it('keeps other questions and answer-only items', () => {
    const kept = [
      { question: 'Which city is the capital of France?', answer: null, kind: 'question' },
      { question: null, answer: 'Mercury', kind: 'question' },
    ];
    const parsed = parsePageAnalysis(reply({ entryQuestions: [...copied, ...kept] }), page);
    assert.deepEqual(parsed.competitions[0].entryQuestions, kept);
  });

  it("drops the example answer-only item unless the page gives that answer", () => {
    const blue = [{ question: null, answer: 'Blue', kind: 'question' }];
    assert.deepEqual(parsePageAnalysis(reply({ entryQuestions: blue }), page).competitions[0].entryQuestions, []);
    const saysBlue = { ...page, text: '**Answer- Blue**' };
    assert.equal(parsePageAnalysis(reply({ entryQuestions: blue }), saysBlue).competitions[0].entryQuestions.length, 1);
  });
});

describe('capture drops other values copied from the prompt examples', () => {
  it('skips a listing whose title is a prompt example, with or without a platform bracket', () => {
    for (const title of ['Win an air up Pro 3 bottle', 'Win 12 Christmas tree ornaments (Instagram)']) {
      const parsed = parsePageAnalysis(reply({ title }), page);
      assert.equal(parsed.competitions.length, 0, title);
      assert.equal(parsed.skipped, 1, title);
    }
  });

  it('keeps an example title the page really uses', () => {
    const real = { ...page, text: 'Win an air up Pro 3 bottle! Enter below.' };
    assert.equal(parsePageAnalysis(reply({ title: 'Win an air up Pro 3 bottle' }), real).competitions.length, 1);
  });

  it('clears an example promoter or prize the page does not mention', () => {
    const parsed = parsePageAnalysis(reply({ promoter: 'Tesco', prizeDescription: 'A Bates saddle of your choice' }), page);
    assert.equal(parsed.competitions[0].promoter, null);
    assert.equal(parsed.competitions[0].prizeDescription, null);
    const real = { ...page, text: 'Tesco is giving away £1,000 cash.' };
    const kept = parsePageAnalysis(reply({ promoter: 'Tesco', prizeDescription: '£1,000 cash' }), real).competitions[0];
    assert.equal(kept.promoter, 'Tesco');
    assert.equal(kept.prizeDescription, '£1,000 cash');
  });

  it('drops the example requirement but keeps real ones', () => {
    const parsed = parsePageAnalysis(reply({ entryRequirements: ['Follow @brand', 'Like the post'] }), page);
    assert.deepEqual(parsed.competitions[0].entryRequirements, ['Like the post']);
  });

  it('does not accept the example mailto address as an entry link', () => {
    const forum = JSON.stringify({
      pageType: 'forum',
      reason: 'thread',
      forum: { name: 'MSE', slug: 'mse' },
      competitions: [{ ...JSON.parse(reply({})).competitions[0], url: 'mailto:win@example.com?subject=PRIZE%20DRAW%2012' }],
    });
    const parsed = parsePageAnalysis(forum, { url: 'https://forum.example/t', title: 'Thread', text: 'Email entry.' });
    assert.equal(parsed.competitions.length, 0);
  });
});

describe('capture of competitions entered by email', () => {
  const mailtoUrl = 'mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049';

  it('asks the model for a mailto link with the required subject', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /mailto:win@example\.com\?subject=PRIZE%20DRAW%2012/);
    assert.match(prompt, /Never put the entrant's answers, name, address/);
  });

  it('keeps a forum listing whose entry link is a mailto link', () => {
    const forum = JSON.stringify({
      pageType: 'forum',
      reason: 'thread',
      forum: { name: 'MSE', slug: 'mse' },
      competitions: [{ ...JSON.parse(reply({})).competitions[0], url: mailtoUrl }],
    });
    const parsed = parsePageAnalysis(forum, { url: 'https://forum.example/t', title: 'T', text: 'x' });
    assert.equal(parsed.skipped, 0);
    assert.equal(parsed.competitions[0].url, mailtoUrl);
  });

  it('keeps a competition page whose entry link is a mailto link', () => {
    const parsed = parsePageAnalysis(reply({ url: mailtoUrl }), page);
    assert.equal(parsed.competitions[0].url, mailtoUrl);
  });

  it('skips a forum listing whose mailto link has no valid address', () => {
    const forum = JSON.stringify({
      pageType: 'forum',
      reason: 'thread',
      forum: null,
      competitions: [{ ...JSON.parse(reply({})).competitions[0], url: 'mailto:nobody' }],
    });
    const parsed = parsePageAnalysis(forum, { url: 'https://forum.example/t', title: 'T', text: 'x' });
    assert.equal(parsed.skipped, 1);
  });

  it('never offers a mailto link as the terms link', () => {
    assert.equal(parseDraftExtras({ termsUrl: 'mailto:a@b.co' }).termsUrl, null);
  });
});

describe('capture entry link of a competition page', () => {
  const mumsnet = { url: 'https://www.mumsnet.com/articles/winter-wonderland-guide', title: 'Guide', text: 'Win a day out. Enter here' };

  it('uses the page address, not another link the model picked', () => {
    const parsed = parsePageAnalysis(reply({ url: 'https://www.mumsnet.com/h/competitions' }), mumsnet);
    assert.equal(parsed.competitions[0].url, mumsnet.url);
  });

  it('keeps a mailto link for a competition entered by email', () => {
    const mailto = 'mailto:win@radiotimes.com?subject=WEEK%2049';
    assert.equal(parsePageAnalysis(reply({ url: mailto }), mumsnet).competitions[0].url, mailto);
  });

  it('uses an off-site link the page contains when a forum thread is read as a competition page', () => {
    const penguin = 'https://www.penguin.co.uk/discover/articles/win-a-signed-copy-of-how-lucky-am-i-and-an-exclusive-mr-skelly-bundle';
    const thread = {
      url: 'https://forums.moneysavingexpert.com/discussion/6693354/e-11-12-win-a-signed-copy#latest',
      title: 'E: 11/12 Win a signed copy — MoneySavingExpert Forum',
      text: `**[Penguin](${penguin})**\n\nurl: **${penguin}**\n\nWe're giving one lucky reader the chance to win.`,
    };
    assert.equal(parsePageAnalysis(reply({ url: penguin }), thread).competitions[0].url, penguin);
  });
  it('ignores an off-site link the page text does not contain', () => {
    const parsed = parsePageAnalysis(reply({ url: 'https://elsewhere.example/win' }), mumsnet);
    assert.equal(parsed.competitions[0].url, mumsnet.url);
  });
  it('treats www and the bare domain as the same site', () => {
    const page = { ...mumsnet, text: 'Win a day out at https://mumsnet.com/h/competitions' };
    const parsed = parsePageAnalysis(reply({ url: 'https://mumsnet.com/h/competitions' }), page);
    assert.equal(parsed.competitions[0].url, mumsnet.url);
  });
  it('still uses each forum item its own entry link', () => {
    const forum = JSON.stringify({
      pageType: 'forum',
      reason: 'thread',
      forum: { name: 'MSE', slug: 'mse' },
      competitions: [{ ...JSON.parse(reply({})).competitions[0], url: mumsnet.url }],
    });
    const parsed = parsePageAnalysis(forum, { url: 'https://forums.example/t/1', title: 'Thread', text: 'x' });
    assert.equal(parsed.competitions[0].url, mumsnet.url);
  });

  it('tells the model a forum thread about one competition is still a forum page', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /includes a thread about\s+a single competition/);
    assert.match(prompt, /A forum thread that merely reports a competition is not one/);
  });
  it('asks for forum signals and a reason before the page type, and keeps them', () => {
    assert.deepEqual(Object.keys((PAGE_ANALYSIS_SCHEMA['properties'] ?? {}) as object).slice(0, 3), ['forumSignals', 'reason', 'pageType']);
    assert.match(buildPageAnalysisPrompt(page), /Quoted promoter text does not make a thread the promoter's page/);
    const content = JSON.stringify({
      ...JSON.parse(reply({})),
      forumSignals: ['Posts: 23,446', '  ', 42, 'Quote and Report links'],
      reason: 'r'.repeat(1500),
    });
    const parsed = parsePageAnalysis(content, page);
    assert.deepEqual(parsed.forumSignals, ['Posts: 23,446', 'Quote and Report links']);
    assert.equal(parsed.reason.length, 1000);
  });
  it('tells the model to use the off-site link when a page sends readers to another website to enter', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /sends readers to another website to enter or to read the full competition/);
    assert.match(prompt, /url is that other website's link, copied exactly/);
  });
  it('tells the model a competition page uses its own address', () => {
    assert.match(buildPageAnalysisPrompt(page), /For a "competition" page, url is this page's own address/);
  });
});

describe('capture entry type rules', () => {
  it('maps a plain web entry to simple-form and keeps other for named routes only', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /a forum post tagged "Website" is entered this way/);
    assert.match(prompt, /When the page does not say how to enter, use null, never "other"/);
  });
});

describe('capture Other rule and suggested label', () => {
  it('tells the model to use other instead of the closest label and to suggest a name', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /When no label fits the main prize, use other\. Never pick a label because it is the closest/);
    assert.match(prompt, /suggestedLabel: only when labels includes other/);
    assert.match(prompt, /books/);
  });
  it('requires suggestedLabel in the schema and offers books as a label', () => {
    const properties = JSON.stringify(PAGE_ANALYSIS_SCHEMA);
    assert.match(properties, /"required":\[[^\]]*"suggestedLabel"/);
    assert.match(properties, /"enum":\[[^\]]*"books"/);
  });
  it('keeps the suggestion on an other listing and trims it', () => {
    const parsed = parsePageAnalysis(reply({ labels: ['other'], suggestedLabel: '  Beauty  ' }), page);
    assert.equal(parsed.competitions[0].suggestedLabel, 'Beauty');
  });
  it('drops the suggestion when labels lack other', () => {
    const parsed = parsePageAnalysis(reply({ labels: ['cash'], suggestedLabel: 'Beauty' }), page);
    assert.equal(parsed.competitions[0].suggestedLabel, null);
  });
  it('returns null for blank and non-string values and caps at 60', () => {
    assert.equal(parseSuggestedLabel('   ', ['other']), null);
    assert.equal(parseSuggestedLabel(42, ['other']), null);
    assert.equal(parseSuggestedLabel(null, ['other']), null);
    assert.equal(parseSuggestedLabel('x'.repeat(80), ['other'])?.length, 60);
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
  it('sends the full list to ingest on a second capture', async () => {
    let sent: readonly unknown[] | undefined = [];
    const result = await capturePage(BOOM_RADIO_PAGE, {
      llm: { complete: async () => BOOM_RADIO_REPLY, embed: async () => [] } as never,
      ingest: (async ({ draft }: { draft: { entryQuestions: readonly unknown[] } }) => {
        sent = draft.entryQuestions;
        return {
          competitionId: 'boom-1',
          decision: 'duplicate',
          tier: 1,
          similarity: null,
          channelAppended: false,
          competition: null,
          filled: ['entryQuestions'],
        };
      }) as never,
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
        drawDate: '2100-01-05',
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
    assert.equal(draft.drawDate, '2100-01-05');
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
      drawDate: '5th of never',
      winnersCount: 0,
      minAge: '18',
      purchaseRequired: 'yes',
      entryRequirements: 'follow us',
      termsUrl: 'javascript:alert(1)',
    });
    assert.equal(extras.competitionType, null);
    assert.equal(extras.startDate, null);
    assert.equal(extras.drawDate, null);
    assert.equal(extras.winnersCount, null);
    assert.equal(extras.minAge, null);
    assert.equal(extras.purchaseRequired, null);
    assert.deepEqual(extras.entryRequirements, []);
    assert.equal(extras.termsUrl, null);
  });

  it('asks the model for every extra field', () => {
    const item = (PAGE_ANALYSIS_SCHEMA as any).properties.competitions.items;
    for (const key of ['promoter', 'competitionType', 'startDate', 'drawDate', 'minAge', 'purchaseRequired', 'entryRequirements', 'termsUrl', 'entryQuestions']) {
      assert.ok(item.properties[key], `schema missing ${key}`);
      assert.ok(item.required.includes(key), `${key} not required`);
    }
    assert.match(buildPageAnalysisPrompt(page), /competitionType: how people enter/);
    assert.match(buildPageAnalysisPrompt(page), /drawDate is the ISO date/);
  });

  it('asks for every entry action, a bonus entry included', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /entryRequirements lists every action needed to enter/);
    assert.match(prompt, /How to enter/);
    assert.match(prompt, /bonus or extra entry/);
  });
});

describe('capture single-call ingest', () => {
  const llm = {
    complete: async () =>
      reply({ entryQuestions: [{ question: 'Which city is the capital of France?', answer: 'Paris', kind: 'question' }] }),
    embed: async () => [],
  };
  const ingest = (decision: 'inserted' | 'duplicate', filled?: string[]) => async () => ({
    competitionId: 'id-1',
    decision,
    tier: decision === 'duplicate' ? (1 as const) : null,
    similarity: null,
    channelAppended: false,
    competition: null,
    ...(filled ? { filled } : {}),
  });
  it('reports the fields ingest filled on an existing listing', async () => {
    const result = await capturePage(page, { llm: llm as never, ingest: ingest('duplicate', ['entryQuestions']) as never });
    assert.deepEqual(result.captured[0].filled, ['entryQuestions']);
  });
  it('reports nothing filled for a new listing', async () => {
    const result = await capturePage(page, { llm: llm as never, ingest: ingest('inserted', []) as never });
    assert.deepEqual(result.captured[0].filled, []);
  });
  it('sends the forum thread in the one ingest payload and makes no other write call', async () => {
    const forumLlm = {
      complete: async () =>
        JSON.stringify({ ...JSON.parse(reply({})), pageType: 'forum', reason: 'thread', forum: { name: 'MSE', slug: 'mse' } }),
      embed: async () => [],
    };
    const payloads: Record<string, unknown>[] = [];
    const result = await capturePage(
      { url: 'https://forum.example/t', title: 'Thread', text: 'Win A https://a.example/win' },
      {
        llm: forumLlm as never,
        ingest: (async (payload: Record<string, unknown>) => {
          payloads.push(payload);
          return { competitionId: 'id-1', decision: 'merged', tier: 2, similarity: null, channelAppended: false, competition: null, filled: ['endDate'] };
        }) as never,
      },
    );
    assert.equal(payloads.length, 1);
    assert.deepEqual(payloads[0]['forum'], { slug: 'mse', name: 'MSE', threadUrl: 'https://forum.example/t', threadTitle: 'Thread' });
    assert.deepEqual(result.captured[0].filled, ['endDate']);
    assert.deepEqual(result.errors, []);
  });
});
describe('capture with ingest-api unavailable', () => {
  const llm = {
    complete: async () => reply({ termsUrl: 'https://acme.example/terms' }),
    embed: async () => [],
  };
  it('reports a queued draft without reading terms', async () => {
    const touched: string[] = [];
    const result = await capturePage(page, {
      llm: llm as never,
      ingest: async () => {
        throw new DraftQueuedError('a'.repeat(64), 'connection refused');
      },
      enrichFromTerms: async () => {
        touched.push('terms');
        return [];
      },
    });
    assert.deepEqual(touched, []);
    assert.deepEqual(result.errors, []);
    assert.equal(result.captured.length, 1);
    assert.equal(result.captured[0].decision, 'queued');
    assert.equal(result.captured[0].competitionId, null);
    assert.equal(result.captured[0].title, 'Win a car');
  });
  it('reports other ingest failures as errors', async () => {
    const failed = await capturePage(page, {
      llm: llm as never,
      ingest: async () => {
        throw new Error('rejected');
      },
    });
    assert.match(failed.errors[0], /rejected/);
    assert.deepEqual(failed.captured, []);
  });
});
describe('enrichDraftFromTerms', () => {
  const response = (decision: 'inserted' | 'duplicate', competition: Record<string, unknown> | null = null) =>
    ({ competitionId: 'id-1', decision, tier: null, similarity: null, channelAppended: false, competition }) as never;
  const termsDraft = { title: 'Win a car', promoter: 'Acme', termsUrl: 'https://acme.example/terms' } as never;
  it('reads the terms once per link and returns the filled fields', async () => {
    const seen = new Set<string>();
    const inputs: unknown[] = [];
    const enrich = async (input: unknown) => {
      inputs.push(input);
      return ['endDate'];
    };
    assert.deepEqual(await enrichDraftFromTerms(enrich, termsDraft, response('inserted'), seen), ['endDate']);
    assert.equal(await enrichDraftFromTerms(enrich, termsDraft, response('inserted'), seen), null);
    assert.deepEqual(inputs, [
      { competitionId: 'id-1', termsUrl: 'https://acme.example/terms', title: 'Win a car', promoter: 'Acme' },
    ]);
  });
  it('reads the terms of a duplicate whose listing still has no closing date', async () => {
    const enrich = async () => ['endDate'];
    assert.deepEqual(
      await enrichDraftFromTerms(enrich, termsDraft, response('duplicate', { endDate: null }), new Set()),
      ['endDate'],
    );
    // A response that does not describe the stored listing cannot show a closing date either.
    assert.deepEqual(await enrichDraftFromTerms(enrich, termsDraft, response('duplicate'), new Set()), ['endDate']);
  });
  it('skips a duplicate that already has a closing date and drafts with no terms link', async () => {
    const enrich = async () => ['endDate'];
    assert.equal(
      await enrichDraftFromTerms(enrich, termsDraft, response('duplicate', { endDate: '2026-12-04' }), new Set()),
      null,
    );
    assert.equal(await enrichDraftFromTerms(enrich, { title: 't' } as never, response('inserted'), new Set()), null);
  });
});
describe('capture terms enrichment', () => {
  const llm = {
    complete: async () => reply({ termsUrl: 'https://acme.example/terms' }),
    embed: async () => [],
  };
  const ingest =
    (decision: 'inserted' | 'merged' | 'duplicate', competition: Record<string, unknown> | null = { status: 'live', title: 'Win a car', promoter: 'Acme' }) =>
    async () => ({
      competitionId: 'id-1',
      decision,
      tier: decision === 'merged' ? (2 as const) : null,
      similarity: null,
      channelAppended: false,
      competition,
    });
  it('reads the terms of an inserted or merged listing and reports the filled fields', async () => {
    for (const decision of ['inserted', 'merged'] as const) {
      const inputs: unknown[] = [];
      const result = await capturePage(page, {
        llm: llm as never,
        ingest: ingest(decision) as never,
        enrichFromTerms: async (input) => {
          inputs.push(input);
          return ['drawDate', 'minAge'];
        },
      });
      assert.deepEqual(inputs, [
        { competitionId: 'id-1', termsUrl: 'https://acme.example/terms', title: 'Win a car', promoter: 'Acme' },
      ]);
      assert.equal(result.captured[0].termsRead, true);
      assert.deepEqual(result.captured[0].filled, ['drawDate', 'minAge']);
      assert.equal(result.captured[0].status, 'live');
      assert.deepEqual(result.errors, []);
    }
  });
  it('prefers the stored terms URL over the one on the page', async () => {
    const urls: string[] = [];
    await capturePage(page, {
      llm: llm as never,
      ingest: ingest('merged', { status: 'pending', title: 'Win a car', promoter: 'Acme', termsUrl: 'https://acme.example/stored' }) as never,
      enrichFromTerms: async ({ termsUrl }) => {
        urls.push(termsUrl);
        return [];
      },
    });
    assert.deepEqual(urls, ['https://acme.example/stored']);
  });
  it('reads the terms of a duplicate that has no closing date yet', async () => {
    const urls: string[] = [];
    const result = await capturePage(page, {
      llm: llm as never,
      ingest: ingest('duplicate', { status: 'pending', title: 'Win a car', promoter: 'Acme', endDate: null }) as never,
      enrichFromTerms: async ({ termsUrl }) => {
        urls.push(termsUrl);
        return ['endDate'];
      },
    });
    assert.deepEqual(urls, ['https://acme.example/terms']);
    assert.equal(result.captured[0].termsRead, true);
    assert.deepEqual(result.captured[0].filled, ['endDate']);
  });
  it('skips duplicates that already have a closing date, listings without a terms URL, and missing enrichment', async () => {
    let calls = 0;
    const enrichFromTerms = async () => {
      calls += 1;
      return [];
    };
    const duplicate = await capturePage(page, {
      llm: llm as never,
      ingest: ingest('duplicate', { status: 'live', title: 'Win a car', promoter: 'Acme', endDate: '2026-12-04' }) as never,
      enrichFromTerms,
    });
    const noUrl = await capturePage(page, {
      llm: { complete: async () => reply({}), embed: async () => [] } as never,
      ingest: ingest('inserted') as never,
      enrichFromTerms,
    });
    const absent = await capturePage(page, { llm: llm as never, ingest: ingest('inserted') as never });
    assert.equal(calls, 0);
    for (const result of [duplicate, noUrl, absent]) {
      assert.equal(result.captured[0].termsRead, false);
    }
  });
  it('keeps the listing and records no error when enrichment throws', async () => {
    const warnings: string[] = [];
    const result = await capturePage(page, {
      llm: llm as never,
      ingest: ingest('inserted') as never,
      enrichFromTerms: async () => {
        throw new Error('terms boom');
      },
      onWarning: (message) => warnings.push(message),
    });
    assert.equal(result.captured.length, 1);
    assert.equal(result.captured[0].termsRead, false);
    assert.deepEqual(result.captured[0].filled, []);
    assert.equal(result.captured[0].status, 'live');
    assert.deepEqual(result.errors, []);
    assert.match(warnings[0], /terms boom/);
  });
  it('reads each distinct terms URL once per capture', async () => {
    const forumReply = JSON.stringify({
      pageType: 'forum',
      reason: 'thread',
      forum: { name: 'Forum', slug: 'forum' },
      competitions: [1, 2, 3].map((n) => ({
        title: `Win prize ${n}`,
        promoter: 'Acme',
        description: 'd',
        url: `https://acme.example/win-${n}`,
        endDate: '2099-12-31',
        labels: ['cars'],
        entryFrequency: null,
        prizeValue: null,
        prizeDescription: null,
        termsUrl: n === 3 ? 'https://acme.example/other-terms' : 'https://acme.example/terms',
        entryQuestions: [],
      })),
    });
    const urls: string[] = [];
    const result = await capturePage(page, {
      llm: { complete: async () => forumReply, embed: async () => [] } as never,
      ingest: (async () => ({ competitionId: 'id', decision: 'inserted', tier: null, similarity: null, channelAppended: false, competition: null })) as never,
      enrichFromTerms: async ({ termsUrl }) => {
        urls.push(termsUrl);
        return [];
      },
    });
    assert.deepEqual(urls, ['https://acme.example/terms', 'https://acme.example/other-terms']);
    assert.deepEqual(result.captured.map((item) => item.termsRead), [true, false, true]);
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
  it('keeps an answer-only entry the model returns', () => {
    const parsed = parsePageAnalysis(forumReply(expected), forumAnswerPage(FORUM_ANSWER_LINES['plain']));
    assert.deepEqual(parsed.competitions[0].entryQuestions, expected);
  });
  it('does not invent an answer the model did not return', () => {
    const parsed = parsePageAnalysis(forumReply([]), forumAnswerPage(FORUM_ANSWER_LINES['plain']));
    assert.deepEqual(parsed.competitions[0].entryQuestions, []);
  });
  it('tells the model how posters write an answer without the question', () => {
    const prompt = buildPageAnalysisPrompt(forumAnswerPage(FORUM_ANSWER_LINES['plain']));
    assert.match(prompt, /Answer- X/);
    assert.match(prompt, /Do not return \[\] when the post states an answer/);
    assert.match(prompt, /never copy the answer into question/);
  });
});
describe('prize fields in the capture prompt', () => {
  it('separates the prize from its value and forbids estimates', () => {
    const prompt = buildPageAnalysisPrompt({ url: 'https://example.com', title: 'Win', text: 'Win a saddle' });
    assert.match(prompt, /prizeDescription names the prize itself/);
    assert.match(prompt, /keep every item it names, with its quantity and its own name or title/);
    assert.match(prompt, /Do not shorten it to the headline or the title/);
    assert.match(prompt, /description is one factual sentence .* giving the context that is not the prize/);
    assert.match(prompt, /Never repeat the prize or list what it includes: prizeDescription holds that/);
    assert.match(prompt, /When the page says nothing beyond the prize, description is an empty string/);
    assert.match(prompt, /prizeValue .* only when the page states it/);
    assert.match(prompt, /Never estimate a value from the prize/);
  });
});
describe('form confirmations are not entry questions', () => {
  it('tells the model that questions about the entrant are form fields, not quiz questions', () => {
    const prompt = buildPageAnalysisPrompt({ url: 'https://example.com', title: 'Win', text: 'Win a getaway' });
    assert.match(prompt, /A quiz question has a factually correct answer/);
    assert.match(prompt, /A question about the entrant themselves has no correct answer/);
    assert.match(prompt, /Yes \/ No radio buttons/);
    assert.match(prompt, /marketing or contact consent/);
  });
});
describe('Secret Escapes form (real page text)', () => {
  it('is a long page whose only questions are an age confirmation and a newsletter choice', () => {
    const { text } = secretEscapesPage();
    assert.ok(text.length > 15_000);
    assert.match(text, /\*\*Are you over 18 years old and a UK resident\?\*\*/);
    assert.match(text, /newsletter/);
    assert.equal(secretEscapesPage().url, SECRET_ESCAPES_URL);
  });
});
describe('prize labels offered to the model', () => {
  it('lists the new labels and says what the widened ones cover', () => {
    const prompt = buildPageAnalysisPrompt({ url: 'https://example.com', title: 'Win', text: 'Win a prize' });
    for (const slug of ['health-beauty', 'fashion', 'pets', 'sports-outdoors', 'hobbies-crafts', 'books', 'cars']) {
      assert.match(prompt, new RegExp(`\\b${slug}\\b`));
    }
    assert.match(prompt, /cars also covers bikes, scooters and other transport/);
    assert.match(prompt, /books also covers films, music and magazine subscriptions/);
    assert.match(prompt, /for example Weddings or Property/);
  });
});
describe('capture tells the user what it could not take in', () => {
  const listing = (n: number) => ({
    title: `Win prize ${n}`,
    promoter: 'Acme',
    description: 'A prize.',
    url: `https://acme.example/win-${n}`,
    endDate: null,
    labels: ['other'],
    entryFrequency: null,
    prizeValue: null,
    prizeDescription: null,
    entryQuestions: [],
  });
  const page = { url: 'https://forum.example/thread', title: 'Thread', text: 'Many competitions' };
  function deps(content: string | Error, ingested: string[] = []) {
    return {
      llm: {
        complete: async () => {
          if (content instanceof Error) {
            throw content;
          }
          return content;
        },
        embed: async () => [],
      },
      ingest: async (payload: { draft: { title: string } }) => {
        ingested.push(payload.draft.title);
        return { decision: 'inserted', competitionId: 'c', tier: null, similarity: null, channelAppended: false, status: 'pending' };
      },
      maxCompetitions: 2,
    } as never;
  }
  it('reports a cut-off reply in plain words and saves nothing', async () => {
    const ingested: string[] = [];
    await assert.rejects(
      capturePage(page, deps(new LlmTruncatedError('test-model stopped at its 4000-token reply limit before it finished.', 4000), ingested)),
      (error: unknown) => {
        assert.equal((error as Error).message, TRUNCATED_REPLY_MESSAGE);
        return true;
      },
    );
    assert.deepEqual(ingested, []);
    assert.match(TRUNCATED_REPLY_MESSAGE, /nothing was saved/);
    assert.match(TRUNCATED_REPLY_MESSAGE, /more competitions than one capture can handle/);
  });
  it('warns, with counts, when the page lists more competitions than one capture keeps', async () => {
    const reply = JSON.stringify({ pageType: 'forum', reason: 'thread', forum: null, competitions: [1, 2, 3, 4, 5].map(listing) });
    const ingested: string[] = [];
    const result = await capturePage(page, deps(reply, ingested));
    assert.deepEqual(ingested, ['Win prize 1', 'Win prize 2']);
    assert.equal(result.skipped, 0);
    assert.deepEqual(result.warnings, [
      'This page lists more competitions than one capture keeps: only the first 2 were captured, and 3 more were left out.',
    ]);
  });
  it('warns when the page text was cut at the character limit', async () => {
    const reply = JSON.stringify({ pageType: 'forum', reason: 'thread', forum: null, competitions: [listing(1)] });
    const result = await capturePage({ ...page, textTruncated: true }, deps(reply));
    assert.deepEqual(result.warnings, [
      'This page is longer than the 60,000 characters one capture reads, so anything after that point was not read.',
    ]);
  });
  it('warns when a frame on the page could not be read', async () => {
    const reply = JSON.stringify({ pageType: 'forum', reason: 'thread', forum: null, competitions: [listing(1)] });
    const result = await capturePage({ ...page, framesUnread: 1 }, deps(reply));
    assert.deepEqual(result.warnings, [
      'Part of this page is in a frame that could not be read: it may be sandboxed or blank, or it did not answer in time. Anything inside it was not captured.',
    ]);
  });
  it('counts the frames that could not be read', async () => {
    const reply = JSON.stringify({ pageType: 'forum', reason: 'thread', forum: null, competitions: [listing(1)] });
    const result = await capturePage({ ...page, framesUnread: 3 }, deps(reply));
    assert.deepEqual(result.warnings, [
      '3 frames on this page could not be read: they may be sandboxed or blank, or they did not answer in time. Anything inside them was not captured.',
    ]);
  });
  it('has no warnings when the whole page was taken in', async () => {
    const reply = JSON.stringify({ pageType: 'forum', reason: 'thread', forum: null, competitions: [listing(1)] });
    assert.deepEqual((await capturePage(page, deps(reply))).warnings, []);
  });
});
describe('label rules for what the prize is', () => {
  it('labels the prize as stated, defines holidays by travel or a stay, and says what tickets covers', () => {
    const prompt = buildPageAnalysisPrompt({ url: 'https://example.com', title: 'Win', text: 'Win a prize' });
    assert.match(prompt, /Label what the prize itself is, as the page states it/);
    assert.match(prompt, /Never label what the winner might also do, need or spend the prize on/);
    assert.match(prompt, /holidays only when the page says the prize includes travel or at least one overnight stay/);
    assert.match(prompt, /tickets covers tickets, days out, events, shows, attractions and experiences/);
    assert.match(prompt, /Never give a holiday holidays alone when the page names its destination/);
  });
});
describe('holiday destination labels', () => {
  const labelsFor = (item: Record<string, unknown>) =>
    [...parsePageAnalysis(reply(item), page).competitions[0].labels].sort();

  it('files a UK holiday that came back as holidays under holidays and uk-holidays', () => {
    assert.deepEqual(
      labelsFor({ title: 'Win a weekend in Cornwall', description: 'Two nights in a Cornish hotel.', labels: ['holidays'] }),
      ['holidays', 'uk-holidays'],
    );
  });
  it('files a holiday abroad that came back as holidays under holidays and foreign-holidays', () => {
    assert.deepEqual(
      labelsFor({
        title: 'Win a trip to Japan',
        description: 'Flights and a week in a Tokyo hotel.',
        labels: ['holidays'],
        prizeDescription: 'A week in Tokyo',
      }),
      ['foreign-holidays', 'holidays'],
    );
  });
  it('adds holidays to a destination label that came back on its own', () => {
    assert.deepEqual(
      labelsFor({ title: 'Win a break in the Lake District', labels: ['uk-holidays'] }),
      ['holidays', 'uk-holidays'],
    );
  });
  it('leaves a holiday with no stated destination as holidays', () => {
    assert.deepEqual(
      labelsFor({ title: 'Win a holiday for two', description: 'A holiday for two people.', labels: ['holidays'] }),
      ['holidays'],
    );
  });
});
describe('a post listing several competitions (TV Choice issue 49)', () => {
  const tvChoice = JSON.parse(
    readFileSync(new URL('./fixtures/mse-tv-choice-49.json', import.meta.url), 'utf8'),
  ) as { url: string; title: string; text: string };
  const LINK = 'https://www.tvchoicemagazine.co.uk/competitions/latest-competitions/tv-choice-issue-49-2026/';
  const item = (title: string, answer: string) => ({
    title, promoter: 'TV Choice', description: 'A magazine competition.', url: LINK, endDate: '2026-12-14', labels: ['cash'],
    entryFrequency: 'one-off', prizeValue: null, prizeDescription: title, entryQuestions: [{ question: null, answer, kind: 'question' }],
  });
  it('gives each competition its unlabelled bold answer in the fixture', () => {
    assert.match(tvChoice.text, /£300 Prize Crosword - \*\*THE RAPTURE\*\*/);
    assert.match(tvChoice.text, /£100 Iceland gift card - \*\*c\) SEVENTIES\*\*/);
  });
  it('tells the model not to copy examples, and no example comes from a test page', () => {
    const prompt = buildPageAnalysisPrompt(tvChoice);
    assert.match(prompt, /never copy an example's words into the output/);
    assert.doesNotMatch(prompt, /Dunvegan|Three Chimneys/);
    assert.doesNotMatch(prompt, /PRO 3 work with sparkling water/);
  });
  it('merges several items sharing one link into one listing that keeps every answer', async () => {
    const reply = JSON.stringify({
      pageType: 'forum', reason: 'thread', forum: null,
      competitions: [item('Win £300 Prize Crossword', 'THE RAPTURE'), item('Win £25 Sudoku', '1'), item('Win £100 Iceland gift card', 'c) SEVENTIES')],
    });
    const parsed = parsePageAnalysis(reply, tvChoice);
    assert.equal(parsed.competitions.length, 1);
    assert.equal(parsed.skipped, 0);
    assert.equal(parsed.sharedLink, 2);
    assert.deepEqual(
      parsed.competitions[0].entryQuestions.map((entry) => [entry.question, entry.answer]),
      [
        [null, 'THE RAPTURE'],
        ['Win £25 Sudoku', '1'],
        ['Win £100 Iceland gift card', 'c) SEVENTIES'],
      ],
    );
    const result = await capturePage(tvChoice, {
      llm: { complete: async () => reply, embed: async () => [] },
      ingest: async () => ({ decision: 'inserted', competitionId: 'c', tier: null, similarity: null, channelAppended: false, status: 'pending' }),
    } as never);
    assert.deepEqual(result.warnings, [
      '2 more items on this page had the same entry link as one already kept, so they were merged into that listing: its questions and answers were added, and its other details were not kept.',
    ]);
  });
});

describe('entry URL cleanup', () => {
  const tracked = 'https://acme.example/win?utm_source=newsletter&utm_medium=email';
  const trackedPage = { url: tracked, title: 'Win a car', text: 'Win a car with Acme.' };
  const plainPage = { url: 'https://acme.example/win', title: 'Win a car', text: 'Win a car with Acme.' };
  const forumThread = 'https://forum.example/threads/123-win-a-car';

  const forumReply = (url: unknown): string =>
    JSON.stringify({
      pageType: 'forum',
      reason: 'thread',
      forum: { name: 'Example Forum', slug: 'example-forum' },
      competitions: [
        {
          title: 'Win a car',
          promoter: 'Acme',
          description: 'A car giveaway.',
          url,
          endDate: '2099-12-31',
          labels: ['cars'],
          entryFrequency: 'daily',
          prizeValue: 20000,
          prizeDescription: 'A new car',
          entryQuestions: [],
        },
      ],
    });

  const inserted = () => ({
    decision: 'inserted',
    competitionId: 'c',
    tier: null,
    similarity: null,
    channelAppended: false,
    status: 'pending',
  });

  it('stores the page address without its tracking parameters', () => {
    const parsed = parsePageAnalysis(reply({ url: tracked }), trackedPage);
    assert.equal(parsed.competitions[0].url, 'https://acme.example/win');
    assert.equal(parsed.originalUrls[0], tracked);
  });

  it("cleans a forum item's own entry link", () => {
    const parsed = parsePageAnalysis(forumReply('https://acme.example/win?fbclid=abc'), {
      url: forumThread,
      title: 'Win a car thread',
      text: 'Thread',
    });
    assert.equal(parsed.competitions[0].url, 'https://acme.example/win');
  });

  it('skips a forum item whose link is the thread itself', () => {
    const parsed = parsePageAnalysis(forumReply(forumThread), {
      url: forumThread,
      title: 'Win a car thread',
      text: 'Thread',
    });
    assert.equal(parsed.competitions.length, 0);
    assert.equal(parsed.skipped, 1);
  });

  it("tells the model the thread's own address is not an entry link", () => {
    const prompt = buildPageAnalysisPrompt(trackedPage);
    assert.match(prompt, /never[\s\S]{0,40}use the thread's own address/);
  });

  it('keeps the tracked link when the cleaned one does not load', async () => {
    const warnings: string[] = [];
    const sent: string[] = [];
    await capturePage(trackedPage, {
      llm: { complete: async () => reply({ url: tracked }), embed: async () => [] },
      ingest: async ({ draft }: { draft: { url: string } }) => {
        sent.push(draft.url);
        return inserted();
      },
      checkEntryUrl: async () => false,
      onWarning: (message: string) => warnings.push(message),
    } as never);
    assert.deepEqual(sent, [tracked]);
    assert.match(warnings.join(' '), /without its tracking parameters did not load/);
  });

  it('keeps the cleaned link when it loads, and only checks links that changed', async () => {
    const checked: string[] = [];
    const sent: string[] = [];
    const deps = (pageToCapture: typeof trackedPage) => ({
      llm: { complete: async () => reply({ url: pageToCapture.url }), embed: async () => [] },
      ingest: async ({ draft }: { draft: { url: string } }) => {
        sent.push(draft.url);
        return inserted();
      },
      checkEntryUrl: async (url: string) => {
        checked.push(url);
        return true;
      },
    });

    await capturePage(trackedPage, deps(trackedPage) as never);
    assert.deepEqual(sent, ['https://acme.example/win']);
    assert.deepEqual(checked, ['https://acme.example/win']);

    sent.length = 0;
    await capturePage(plainPage, deps(plainPage) as never);
    assert.deepEqual(sent, ['https://acme.example/win']);
    // Nothing was stripped from this link, so there was nothing to check.
    assert.equal(checked.length, 1);
  });
});

describe('capture model limits', () => {
  it('reads CAPTURE_MAX_TOKENS and CAPTURE_TIMEOUT_MS, falling back to the defaults', () => {
    assert.equal(resolveCaptureMaxTokens(undefined), CAPTURE_MAX_TOKENS);
    assert.equal(resolveCaptureTimeoutMs(undefined), CAPTURE_TIMEOUT_MS);
    assert.equal(resolveCaptureMaxTokens('16000'), 16000);
    assert.equal(resolveCaptureTimeoutMs('600000'), 600000);
    for (const raw of ['', '0', '-5', 'lots']) {
      assert.equal(resolveCaptureMaxTokens(raw), CAPTURE_MAX_TOKENS, raw);
      assert.equal(resolveCaptureTimeoutMs(raw), CAPTURE_TIMEOUT_MS, raw);
    }
  });

  it('passes the limits to the model call', async () => {
    const seen: { maxTokens?: number; timeoutMs?: number }[] = [];
    const llm = {
      complete: async (request: { maxTokens?: number; timeoutMs?: number }) => {
        seen.push({ maxTokens: request.maxTokens, timeoutMs: request.timeoutMs });
        return JSON.stringify({ forumSignals: [], reason: 'nothing', pageType: 'other', forum: null, competitions: [] });
      },
      embed: async () => [],
    } as never;
    const analysis = await analysePage({ url: 'https://example.com/', title: 'T', text: 'x' }, llm, {
      maxTokens: 16000,
      timeoutMs: 600000,
    });
    assert.equal(analysis.pageType, 'other');
    assert.deepEqual(seen, [{ maxTokens: 16000, timeoutMs: 600000 }]);
  });
});

describe('one entry page with several puzzles (Sun puzzles thread)', () => {
  const sun = JSON.parse(readFileSync(new URL('./fixtures/mse-sun-puzzles.json', import.meta.url), 'utf8')) as {
    url: string;
    title: string;
    text: string;
  };
  const LINK = 'https://www.thesun.co.uk/fabulous/31220926/sun-puzzles-200-cash-prize-win/';
  it('has the three puzzle answers written after a dash in the fixture', () => {
    assert.match(sun.text, /£100 CROSSWORD- Rochelle Humes/);
    assert.match(sun.text, /£50 ARROWORD- Big Zuu/);
    assert.match(sun.text, /£50 WORDSEARCH- purcell/);
  });
  it('tells the model one entry page is one competition, and that a word after a puzzle name is its answer', () => {
    const prompt = buildPageAnalysisPrompt(sun);
    assert.match(prompt, /One entry page is one competition/);
    assert.match(prompt, /return ONE item for that link, with one entryQuestions item per puzzle/);
    assert.match(prompt, /question is the puzzle's name as written \(with its prize\),\s+answer is the text after the dash or colon/);
  });
  it('keeps every answer when the model still returns one item per puzzle', () => {
    const item = (title: string, question: string, answer: string) => ({
      title, promoter: 'The Sun', description: '', url: LINK, endDate: '2026-12-11', labels: ['cash'], entryFrequency: 'one-off',
      prizeValue: null, prizeDescription: title, entryQuestions: [{ question, answer, kind: 'question' }],
    });
    const reply = JSON.stringify({
      forumSignals: [], reason: 'thread', pageType: 'forum', forum: null,
      competitions: [
        item('Win £100 crossword prize', '£100 CROSSWORD', 'Rochelle Humes'),
        item('Win £50 arroword prize', '£50 ARROWORD', 'Big Zuu'),
        item('Win £50 wordsearch prize', '£50 WORDSEARCH', 'purcell'),
      ],
    });
    const parsed = parsePageAnalysis(reply, sun);
    assert.equal(parsed.competitions.length, 1);
    assert.deepEqual(
      parsed.competitions[0].entryQuestions.map((entry) => [entry.question, entry.answer]),
      [
        ['£100 CROSSWORD', 'Rochelle Humes'],
        ['£50 ARROWORD', 'Big Zuu'],
        ['£50 WORDSEARCH', 'purcell'],
      ],
    );
  });
});

describe('a poster remark that mentions answers (uDiscover vinyl thread)', () => {
  const vinyl = JSON.parse(readFileSync(new URL('./fixtures/mse-udiscover-vinyl.json', import.meta.url), 'utf8')) as {
    url: string;
    title: string;
    text: string;
  };
  it('has the remark in the fixture and no quiz', () => {
    assert.match(vinyl.text, /When I entered, the answer boxes were white on white/);
    assert.doesNotMatch(vinyl.text, /\?\s*$/m);
  });
  it('tells the model a remark about entering is a comment, not an answer, while first-person answers still count', () => {
    const prompt = buildPageAnalysisPrompt(vinyl);
    assert.match(prompt, /A poster's remark about entering is a comment, not an answer, even when it contains the word\s+"answer"/);
    assert.match(prompt, /"I put X", "I went with c\) Blue" give X and\s+c\) Blue/);
    assert.match(prompt, /When a post has no quiz, entryQuestions is \[\] whatever its remarks say/);
  });
  it('does not use the test page\'s own remark as a prompt example', () => {
    const prompt = buildPageAnalysisPrompt({ url: 'https://example.com/', title: 'T', text: 'x' });
    assert.doesNotMatch(prompt, /white on white/);
  });
});
describe('one prize on several websites (MSE beanbag thread)', () => {
  const thread = JSON.parse(
    readFileSync(new URL('./fixtures/mse-beanbag-sites.json', import.meta.url), 'utf8'),
  ) as { url: string; title: string; text: string };
  const links = [...thread.text.matchAll(/\*\*(https:\/\/[^*]+)\*\*/g)].map((match) => match[1]);
  // What the model returned for this thread: the headline for every link, and a brand the page never names.
  const modelReply = JSON.stringify({
    pageType: 'forum',
    reason: 'thread',
    forum: { name: 'MoneySavingExpert', slug: 'moneysavingexpert' },
    competitions: links.map((url) => ({
      title: 'Win Ten icon beanbag kids cosy combinations (Woman & Home)',
      promoter: 'Woman & Home',
      description: '',
      url,
      endDate: '2027-01-05',
      labels: ['home-garden'],
      entryFrequency: 'daily',
      prizeValue: null,
      prizeDescription: 'Ten icon beanbag kids cosy combinations',
      entryQuestions: [{ question: 'What is traditionally found inside a beanbag?', answer: 'Polystyrene beads', kind: 'question' }],
    })),
  });

  it('keeps all six links as listings', () => {
    assert.equal(links.length, 6);
    assert.equal(parsePageAnalysis(modelReply, thread).competitions.length, 6);
  });
  it('drops a promoter the page never names, and the brand bracket made from it', () => {
    const parsed = parsePageAnalysis(modelReply, thread);
    for (const draft of parsed.competitions) {
      assert.equal(draft.promoter, null);
      assert.equal(draft.title, 'Win Ten icon beanbag kids cosy combinations');
    }
  });
  it('keeps a promoter the page names, however it is punctuated', () => {
    assert.equal(namedOnPage("Woman's Own", { title: 'T', text: 'Win with Woman’s Own magazine' }), true);
    assert.equal(namedOnPage('Boots UK Ltd', { title: 'T', text: 'Win a Boots voucher' }), true);
    assert.equal(namedOnPage('Woman & Home', thread), false);
    // A brand inside a web address is not named on the page.
    assert.equal(namedOnPage('Whatsontv', { title: 'T', text: 'https://comps.whatsontv.co.uk/win' }), false);
  });
  it('tells the model not to work a brand out from a web address', () => {
    const prompt = buildPageAnalysisPrompt(thread);
    assert.match(prompt, /Never work a promoter out from a link's web address/);
    assert.match(prompt, /take each title from the text about that competition/);
  });
  it('gives each listing its entry page title, and sends those titles to ingest', async () => {
    const titles: string[] = [];
    const embedded: string[] = [];
    const read: string[] = [];
    const result = await capturePage(thread, {
      llm: {
        complete: async () => modelReply,
        embed: async (text: string) => {
          embedded.push(text);
          return [];
        },
      } as never,
      readEntryTitle: async (url) => {
        read.push(url);
        return `Win a kids beanbag | ${new URL(url).hostname}`;
      },
      ingest: (async (payload: { draft: { title: string } }) => {
        titles.push(payload.draft.title);
        return { competitionId: 'c', decision: 'inserted', tier: null, similarity: null, channelAppended: false, competition: null };
      }) as never,
    });
    assert.equal(read.length, 6);
    assert.equal(new Set(titles).size, 6);
    assert.ok(titles.includes('Win a kids beanbag | comps.whatsontv.co.uk'));
    assert.ok(embedded.every((text) => !text.includes('Woman & Home')));
    assert.deepEqual(result.errors, []);
  });
});

describe('useEntryPageTitles', () => {
  const draft = (title: string, url: string) => ({ ...parsePageAnalysis(reply({}), page).competitions[0], title, url });

  it('reads only listings that share a title, and only http(s) links', async () => {
    const read: string[] = [];
    const out = await useEntryPageTitles(
      [
        draft('Win a car', 'https://a.example/1'),
        draft('Win a car', 'https://b.example/2'),
        draft('Win a car', 'mailto:enter@c.example'),
        draft('Win a bike', 'https://d.example/3'),
      ],
      async (url) => {
        read.push(url);
        return `Win a car at ${new URL(url).hostname}`;
      },
    );
    assert.deepEqual(read, ['https://a.example/1', 'https://b.example/2']);
    assert.deepEqual(out.map((item) => item.title), ['Win a car at a.example', 'Win a car at b.example', 'Win a car', 'Win a bike']);
  });
  it('keeps the title and warns when a page cannot be read', async () => {
    const warnings: string[] = [];
    const out = await useEntryPageTitles(
      [draft('Win a car', 'https://a.example/1'), draft('Win a car', 'https://b.example/2')],
      async (url) => (url.includes('a.example') ? 'Win a car from A' : null),
      (message) => warnings.push(message),
    );
    assert.deepEqual(out.map((item) => item.title), ['Win a car from A', 'Win a car']);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /could not be read/);
  });
  it('reads nothing for a single listing or without a reader', async () => {
    let calls = 0;
    await useEntryPageTitles([draft('Win a car', 'https://a.example/1')], async () => {
      calls += 1;
      return 'x';
    });
    assert.equal(calls, 0);
    const out = await useEntryPageTitles([draft('Win a car', 'https://a.example/1'), draft('Win a car', 'https://b.example/2')]);
    assert.deepEqual(out.map((item) => item.title), ['Win a car', 'Win a car']);
  });
  it(`reads at most ${MAX_ENTRY_TITLE_READS} pages`, async () => {
    let calls = 0;
    const drafts = Array.from({ length: MAX_ENTRY_TITLE_READS + 3 }, (_, index) => draft('Win a car', `https://s${index}.example/`));
    await useEntryPageTitles(drafts, async () => {
      calls += 1;
      return 'Win a car somewhere';
    });
    assert.equal(calls, MAX_ENTRY_TITLE_READS);
  });
});

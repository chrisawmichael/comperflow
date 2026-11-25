import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PAGE_ANALYSIS_SCHEMA, buildPageAnalysisPrompt, parsePageAnalysis } from '../src/capture';
import { parseDraftExtras } from '../src/draft-fields';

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
        entryQuestion: null,
        entryAnswer: null,
        ...item,
      },
    ],
  });
}

describe('capture quiz question', () => {
  it('keeps a question the page asks even when the answer is not stated', () => {
    const parsed = parsePageAnalysis(
      reply({ entryQuestion: 'Which city is the capital of France?', entryAnswer: null }),
      page,
    );
    assert.equal(parsed.competitions[0].entryQuestion, 'Which city is the capital of France?');
    assert.equal(parsed.competitions[0].entryAnswer, null);
  });

  it('drops an answer that has no question', () => {
    const parsed = parsePageAnalysis(reply({ entryQuestion: null, entryAnswer: 'Paris' }), page);
    assert.equal(parsed.competitions[0].entryAnswer, null);
  });

  it('tells the model to capture the question without requiring a stated answer', () => {
    const prompt = buildPageAnalysisPrompt(page);
    assert.match(prompt, /even when the answer is not given/);
    assert.match(prompt, /infer it from the cues/);
    assert.match(prompt, /emojis or ticks beside one option/);
    assert.doesNotMatch(prompt, /only when the page states the question and its answer/);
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
    for (const key of ['promoter', 'competitionType', 'startDate', 'minAge', 'purchaseRequired', 'entryRequirements', 'termsUrl']) {
      assert.ok(item.properties[key], `schema missing ${key}`);
      assert.ok(item.required.includes(key), `${key} not required`);
    }
    assert.match(buildPageAnalysisPrompt(page), /competitionType: how people enter/);
  });
});

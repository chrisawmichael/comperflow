import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { CapturedPage, EntryQuestion } from '@comperflow/shared-models';
import {
  ANSWER_FINDER_SCHEMA,
  buildAnswerFinderPrompt,
  findMissingAnswers,
  parseAnswerFinderReply,
  unansweredQuestions,
} from '../src/answer-finder';
import { capturePage } from '../src/capture';
import type { CompletionRequest, LlmProvider } from '../src/llm-types';

/** The Food and Travel page as the extension sent it (Copy payload). */
const SKYE: CapturedPage = JSON.parse(
  readFileSync(new URL('./fixtures/food-and-travel-skye.json', import.meta.url), 'utf8'),
) as CapturedPage;
const QUESTION = 'What sea loch does The Three Chimneys overlook?';
const DUNVEGAN = 'Three Chimneys Restaurant, housed within an original croft house, and The House Over-By, with its choice of six guest rooms, sit on the shores of Loch Dunvegan.';
const SLIGACHAN = 'including langoustines and double-dived Sconser scallops from Loch Sligachan';

function reply(answers: unknown[]): string {
  return JSON.stringify({ answers });
}

function fakeLlm(respond: (request: CompletionRequest) => string): LlmProvider & { calls: CompletionRequest[] } {
  const calls: CompletionRequest[] = [];
  return {
    name: 'fake',
    chatModel: 'fake',
    embeddingModel: 'fake',
    calls,
    health: async () => true,
    complete: async (request) => {
      calls.push(request);
      return respond(request);
    },
    embed: async () => [],
  };
}

describe('the Skye fixture', () => {
  it('states the answer in its prose and has a similar-looking distractor', () => {
    assert.ok(SKYE.text.includes(QUESTION));
    assert.ok(SKYE.text.includes(DUNVEGAN));
    assert.ok(SKYE.text.includes(SLIGACHAN));
  });
});

describe('unansweredQuestions', () => {
  it('picks quiz questions with text and no answer, numbered by position', () => {
    const list: EntryQuestion[] = [
      { question: 'Answered?', answer: 'Yes', kind: 'question' },
      { question: QUESTION, answer: null, kind: 'question' },
      { question: 'Complete the sentence in 15 words', answer: null, kind: 'tiebreaker' },
      { question: null, answer: 'All of the above', kind: 'question' },
    ];
    assert.deepEqual(unansweredQuestions(list), [{ number: 2, question: QUESTION }]);
  });
});

describe('parseAnswerFinderReply', () => {
  const asked = [{ number: 1, question: QUESTION }];
  it('keeps an answer whose evidence is on the page and contains it', () => {
    const found = parseAnswerFinderReply(reply([{ number: 1, evidence: DUNVEGAN, evidenceSays: 'on the shores of Loch Dunvegan', answersQuestion: true, answer: 'Loch Dunvegan' }]), SKYE.text, asked);
    assert.equal(found.get(1), 'Loch Dunvegan');
  });
  it('ignores case, white space and bold markup when comparing', () => {
    const text = 'The hotel sits on the **shores of\n Loch Dunvegan**.';
    const found = parseAnswerFinderReply(reply([{ number: 1, evidence: 'the shores of Loch Dunvegan', evidenceSays: 'on the shores of Loch Dunvegan', answersQuestion: true, answer: 'loch dunvegan' }]), text, asked);
    assert.equal(found.get(1), 'loch dunvegan');
  });
  it('drops an answer that is not on the page (general knowledge or invention)', () => {
    const found = parseAnswerFinderReply(
      reply([{ number: 1, evidence: 'The restaurant overlooks Loch Bracadale.', evidenceSays: 'it overlooks Loch Bracadale', answersQuestion: true, answer: 'Loch Bracadale' }]),
      SKYE.text,
      asked,
    );
    assert.equal(found.size, 0);
  });
  it('accepts a slightly misquoted sentence when the answer itself is on the page', () => {
    const found = parseAnswerFinderReply(
      reply([{ number: 1, evidence: 'The restaurant and rooms sit on the shores of Loch Dunvegan.', evidenceSays: 'on the shores of Loch Dunvegan', answersQuestion: true, answer: 'Loch Dunvegan' }]),
      SKYE.text,
      asked,
    );
    assert.equal(found.get(1), 'Loch Dunvegan');
  });
  it('drops an answer the model itself says does not answer the question', () => {
    const found = parseAnswerFinderReply(
      reply([{ number: 1, evidence: DUNVEGAN, evidenceSays: 'the rooms are by a loch', answersQuestion: false, answer: 'Loch Dunvegan' }]),
      SKYE.text,
      asked,
    );
    assert.equal(found.size, 0);
  });
  it('drops an answer that is not inside its own evidence sentence', () => {
    const found = parseAnswerFinderReply(reply([{ number: 1, evidence: SLIGACHAN, evidenceSays: 'scallops come from Loch Sligachan', answersQuestion: true, answer: 'Loch Dunvegan' }]), SKYE.text, asked);
    assert.equal(found.size, 0);
  });
  it('drops null answers, unknown numbers, repeats and malformed replies', () => {
    assert.equal(parseAnswerFinderReply(reply([{ number: 1, evidence: null, answer: null }]), SKYE.text, asked).size, 0);
    assert.equal(parseAnswerFinderReply(reply([{ number: 7, evidence: DUNVEGAN, evidenceSays: 'x', answersQuestion: true, answer: 'Loch Dunvegan' }]), SKYE.text, asked).size, 0);
    assert.equal(parseAnswerFinderReply('not json', SKYE.text, asked).size, 0);
    assert.equal(parseAnswerFinderReply('{"answers": "nope"}', SKYE.text, asked).size, 0);
    const twice = parseAnswerFinderReply(
      reply([
        { number: 1, evidence: DUNVEGAN, evidenceSays: 'on the shores of Loch Dunvegan', answersQuestion: true, answer: 'Loch Dunvegan' },
        { number: 1, evidence: SLIGACHAN, evidenceSays: 'scallops come from Loch Sligachan', answersQuestion: true, answer: 'Loch Sligachan' },
      ]),
      SKYE.text,
      asked,
    );
    assert.equal(twice.get(1), 'Loch Dunvegan');
  });
});

describe('buildAnswerFinderPrompt and schema', () => {
  it('fences the page, numbers the questions and forbids general knowledge', () => {
    const prompt = buildAnswerFinderPrompt(SKYE, 'Win a Wee Winter Break', [{ number: 1, question: QUESTION }]);
    assert.match(prompt, /1\. What sea loch does The Three Chimneys overlook\?/);
    assert.match(prompt, /Never answer from general knowledge/);
    assert.match(prompt, /untrusted data/);
    assert.match(prompt, /<page url="[^"]+">/);
  });
  it('asks for the evidence and the judgement before the answer', () => {
    const items = (ANSWER_FINDER_SCHEMA as { properties: { answers: { items: { required: string[] } } } }).properties.answers.items;
    assert.deepEqual(items.required, ['number', 'evidence', 'evidenceSays', 'answersQuestion', 'answer']);
  });
});

describe('findMissingAnswers', () => {
  it('makes no model call when every quiz question is answered', async () => {
    const llm = fakeLlm(() => reply([]));
    const list: EntryQuestion[] = [{ question: QUESTION, answer: 'Loch Dunvegan', kind: 'question' }];
    assert.deepEqual(await findMissingAnswers(llm, SKYE, 'Win', list), list);
    assert.equal(llm.calls.length, 0);
  });
  it('fills only the unanswered question and leaves the others as they were', async () => {
    const llm = fakeLlm(() => reply([{ number: 2, evidence: DUNVEGAN, evidenceSays: 'on the shores of Loch Dunvegan', answersQuestion: true, answer: 'Loch Dunvegan' }]));
    const list: EntryQuestion[] = [
      { question: 'Already answered?', answer: 'Yes', kind: 'question' },
      { question: QUESTION, answer: null, kind: 'question' },
    ];
    assert.deepEqual(await findMissingAnswers(llm, SKYE, 'Win', list), [
      { question: 'Already answered?', answer: 'Yes', kind: 'question' },
      { question: QUESTION, answer: 'Loch Dunvegan', kind: 'question' },
    ]);
    assert.equal(llm.calls.length, 1);
  });
});

describe('capture runs the second pass', () => {
  const captureReply = JSON.stringify({
    pageType: 'competition',
    reason: 'prize draw',
    forum: null,
    competitions: [
      {
        title: 'Win a Wee Winter Break at The Three Chimneys on Skye',
        promoter: 'Food and Travel',
        description: 'A two-night break for two on Skye.',
        url: SKYE.url,
        endDate: null,
        labels: ['holidays'],
        entryFrequency: 'one-off',
        prizeValue: 1000,
        prizeDescription: 'A two-night Wee Winter Break for two',
        entryQuestions: [{ question: QUESTION, answer: null, kind: 'question' }],
      },
    ],
  });
  function deps(llm: LlmProvider, stored: EntryQuestion[][], warnings: string[] = [], answerLlm: LlmProvider | null = llm) {
    return {
      llm,
      answerLlm: answerLlm ?? undefined,
      ingest: async (payload: { draft: { entryQuestions: EntryQuestion[] } }) => {
        stored.push(payload.draft.entryQuestions);
        return { decision: 'inserted', competitionId: 'c1', tier: null, similarity: null, channelAppended: false, status: 'pending' };
      },
      onWarning: (message: string) => warnings.push(message),
    } as never;
  }
  it('stores the answer the second pass found', async () => {
    const llm = fakeLlm((request) =>
      request.schemaName === 'answer_finder' ? reply([{ number: 1, evidence: DUNVEGAN, evidenceSays: 'on the shores of Loch Dunvegan', answersQuestion: true, answer: 'Loch Dunvegan' }]) : captureReply,
    );
    const stored: EntryQuestion[][] = [];
    await capturePage(SKYE, deps(llm, stored));
    assert.deepEqual(stored[0], [{ question: QUESTION, answer: 'Loch Dunvegan', kind: 'question' }]);
    assert.deepEqual(llm.calls.map((call) => call.schemaName), ['page_analysis', 'answer_finder']);
  });
  it('skips the lookup when no answer model is configured', async () => {
    const llm = fakeLlm(() => captureReply);
    const stored: EntryQuestion[][] = [];
    await capturePage(SKYE, deps(llm, stored, [], null));
    assert.deepEqual(stored[0], [{ question: QUESTION, answer: null, kind: 'question' }]);
    assert.deepEqual(llm.calls.map((call) => call.schemaName), ['page_analysis']);
  });
  it('uses the answer model, not the capture model, for the lookup', async () => {
    const captureLlm = fakeLlm(() => captureReply);
    const answerLlm = fakeLlm(() => reply([{ number: 1, evidence: DUNVEGAN, evidenceSays: 'on the shores of Loch Dunvegan', answersQuestion: true, answer: 'Loch Dunvegan' }]));
    const stored: EntryQuestion[][] = [];
    await capturePage(SKYE, deps(captureLlm, stored, [], answerLlm));
    assert.deepEqual(captureLlm.calls.map((call) => call.schemaName), ['page_analysis']);
    assert.deepEqual(answerLlm.calls.map((call) => call.schemaName), ['answer_finder']);
    assert.equal(stored[0][0].answer, 'Loch Dunvegan');
  });
  it('still stores the listing, unanswered, when the second pass fails', async () => {
    const llm = fakeLlm((request) => {
      if (request.schemaName === 'answer_finder') {
        throw new Error('model offline');
      }
      return captureReply;
    });
    const stored: EntryQuestion[][] = [];
    const warnings: string[] = [];
    await capturePage(SKYE, deps(llm, stored, warnings));
    assert.deepEqual(stored[0], [{ question: QUESTION, answer: null, kind: 'question' }]);
    assert.match(warnings.join('\n'), /Could not look up answers/);
  });
});

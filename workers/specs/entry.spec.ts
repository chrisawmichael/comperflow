import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildEntryPrompt } from '../src/entry';

const snapshot = { title: 'Win cash', url: 'https://boom.example/win', text: 'Quiz', fields: [] };
const target = { url: 'https://boom.example/win' };

describe('buildEntryPrompt', () => {
  it('numbers several questions with their known answers and states the one rule', () => {
    const prompt = buildEntryPrompt(
      {
        ...target,
        questions: [
          { question: "Who sang the UK's 1969 Eurovision entry?", answer: 'Lulu', kind: 'question' },
          { question: 'Which Prime Minister followed Harold Wilson in 1970', answer: 'Edward Heath', kind: 'question' },
          { question: 'Which album had Baker Street?', answer: null, kind: 'question' },
        ],
      },
      snapshot,
      {},
      false,
      [],
    );
    assert.match(prompt, /1\. Quiz question: Who sang the UK's 1969 Eurovision entry\?\n {3}Known answer: Lulu/);
    assert.match(prompt, /2\. Quiz question: Which Prime Minister followed Harold Wilson in 1970\n {3}Known answer: Edward Heath/);
    assert.match(prompt, /3\. Quiz question: Which album had Baker Street\?\n {3}Known answer: \(none\)/);
    assert.match(prompt, /Use each known answer only for its own question/);
  });

  it('labels a tie-breaker and shows an answer with no captured question', () => {
    const prompt = buildEntryPrompt(
      {
        ...target,
        questions: [
          { question: 'Finish the sentence: I love this because...', answer: null, kind: 'tiebreaker' },
          { question: null, answer: 'CEWE PHOTOBOOK', kind: 'question' },
        ],
      },
      snapshot,
      {},
      false,
      [],
    );
    assert.match(prompt, /1\. Tie-breaker: Finish the sentence/);
    assert.match(prompt, /2\. Quiz question: \(not captured\)\n {3}Known answer: CEWE PHOTOBOOK/);
  });

  it('has no quiz block without questions', () => {
    for (const questions of [undefined, []]) {
      const prompt = buildEntryPrompt({ ...target, questions }, snapshot, {}, false, []);
      assert.doesNotMatch(prompt, /Quiz question|Tie-breaker|Quiz questions and known answers/);
    }
  });
});

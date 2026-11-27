import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ENTRY_QUESTIONS_SCHEMA, parseEntryQuestions, resolveEntryQuestions } from '../src/entry-questions';

describe('parseEntryQuestions', () => {
  it('keeps order, trims text and reads an unknown kind as question', () => {
    assert.deepEqual(
      parseEntryQuestions([
        { question: '  First?  ', answer: ' A ', kind: 'question' },
        { question: 'Second?', answer: null, kind: 'tiebreaker' },
        { question: 'Third?', answer: null, kind: 'mystery' },
      ]),
      [
        { question: 'First?', answer: 'A', kind: 'question' },
        { question: 'Second?', answer: null, kind: 'tiebreaker' },
        { question: 'Third?', answer: null, kind: 'question' },
      ],
    );
  });

  it('drops empty items, non-objects and repeated questions, ignoring case, punctuation and options', () => {
    const list = parseEntryQuestions([
      { question: 'Capital of France? Options: Paris / Lyon', answer: 'Paris' },
      { question: 'capital of france', answer: 'Lyon' },
      { question: ' ', answer: ' ' },
      null,
      'text',
      [],
    ]);
    assert.deepEqual(list, [{ question: 'Capital of France? Options: Paris / Lyon', answer: 'Paris', kind: 'question' }]);
  });

  it('moves "Answer: X" out of the question', () => {
    assert.deepEqual(parseEntryQuestions([{ question: 'Answer: Lulu', answer: null }]), [
      { question: null, answer: 'Lulu', kind: 'question' },
    ]);
  });

  it('caps the list at 10 and each text at 2000 characters', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ question: `Question ${String.fromCharCode(97 + i)}`, answer: null }));
    assert.equal(parseEntryQuestions(many).length, 10);
    const [long] = parseEntryQuestions([{ question: 'q'.repeat(3000), answer: 'a'.repeat(3000) }]);
    assert.equal(long.question?.length, 2000);
    assert.equal(long.answer?.length, 2000);
  });

  it('gives an empty list for anything that is not an array', () => {
    for (const value of [undefined, null, 'x', 4, {}]) {
      assert.deepEqual(parseEntryQuestions(value), []);
    }
  });
});

describe('resolveEntryQuestions', () => {
  const stored = [{ question: 'Stored?', answer: 'yes', kind: 'question' as const }];

  it('uses the request list when it has items', () => {
    const result = resolveEntryQuestions({ entryQuestions: [{ question: 'Sent?', answer: 'no' }] }, stored);
    assert.deepEqual(result, [{ question: 'Sent?', answer: 'no', kind: 'question' }]);
  });

  it('falls back to the stored list when the request has none', () => {
    assert.deepEqual(resolveEntryQuestions({}, stored), stored);
    assert.deepEqual(resolveEntryQuestions({ entryQuestions: [] }, stored), stored);
  });
});

describe('ENTRY_QUESTIONS_SCHEMA', () => {
  it('requires every property and allows at most 10 items', () => {
    const schema = ENTRY_QUESTIONS_SCHEMA as { maxItems: number; items: { required: string[] } };
    assert.equal(schema.maxItems, 10);
    assert.deepEqual(schema.items.required, ['question', 'answer', 'kind']);
  });
});

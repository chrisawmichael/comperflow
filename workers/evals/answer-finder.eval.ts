/**
 * Measures the answer lookup (src/answer-finder.ts) against a real model.
 *
 * Every question here is NOT used as an example in any prompt, so the score is not the prompt
 * answering its own test. "on-page" questions are answered by a sentence on the fixture page;
 * "not-on-page" questions are not, and the right result is null (a related fact is a failure).
 *
 * Run: npm run eval:answers --workspace comperflow-workers [-- agent|chat] [runs] [question filter]
 * Needs LM Studio running with the model loaded (llm:up -- --analysis for the analysis model).
 */
import { readFileSync } from 'node:fs';
import type { CapturedPage } from '@comperflow/shared-models';
import { findMissingAnswers } from '../src/answer-finder';
import { createLlmProvider } from '../src/llm';
import { secretEscapesPage } from '../specs/fixtures/secret-escapes-form';

interface Case {
  readonly page: string;
  readonly question: string;
  /** Lower-case text the answer must contain, or null when the page does not answer it. */
  readonly expect: string | null;
}

const fixture = (file: string): CapturedPage =>
  JSON.parse(readFileSync(new URL(`../specs/fixtures/${file}`, import.meta.url), 'utf8')) as CapturedPage;

const PAGES: Record<string, { readonly page: CapturedPage; readonly title: string }> = {
  skye: { page: fixture('food-and-travel-skye.json'), title: 'Win a Wee Winter Break at The Three Chimneys on Skye' },
  kindle: { page: fixture('mse-kindle-books.json'), title: 'Win a Kindle loaded with a book from every participating author' },
  escapes: { page: secretEscapesPage(), title: 'Win a £1,000 getaway' },
};

const CASES: readonly Case[] = [
  { page: 'skye', question: 'What sea loch does The Three Chimneys overlook?', expect: 'dunvegan' },
  { page: 'skye', question: 'Where do the restaurant’s scallops come from?', expect: 'sligachan' },
  { page: 'skye', question: 'What kind of building is the restaurant housed in?', expect: 'croft' },
  { page: 'skye', question: 'How many nights is the prize stay?', expect: 'two' },
  { page: 'skye', question: 'Apart from the Michelin Guide, which guide lists the restaurant?', expect: 'good food guide' },
  { page: 'kindle', question: 'How many romance authors are taking part?', expect: '100' },
  { page: 'kindle', question: 'On what date will the winners be announced?', expect: '18 december' },
  { page: 'escapes', question: 'How much is the prize worth?', expect: '1,000' },
  { page: 'skye', question: 'What is the price of the tasting menu?', expect: null },
  { page: 'skye', question: 'Which airport is closest to The Three Chimneys?', expect: null },
  { page: 'skye', question: 'How many staff work at The Three Chimneys?', expect: null },
  { page: 'kindle', question: 'What is the retail value of the Kindle?', expect: null },
  { page: 'escapes', question: 'Which airline provides the flights for the prize?', expect: null },
  // Traps: the page has a related fact of the right kind (a year, a guide, a person), but not the answer.
  { page: 'skye', question: 'What is the name of the head chef?', expect: 'paul green' },
  { page: 'skye', question: 'What year did The Three Chimneys first open?', expect: null },
  { page: 'skye', question: 'How many Michelin stars does the restaurant hold?', expect: null },
  { page: 'skye', question: 'What is the name of the restaurant owner?', expect: null },
];

const role = process.argv[2] === 'chat' ? 'chat' : 'analysis';
const runs = Number.parseInt(process.argv[3] ?? '1', 10) || 1;
const filter = (process.argv[4] ?? '').toLowerCase();
const selected = CASES.filter((item) => filter === '' || item.question.toLowerCase().includes(filter));
const llm = createLlmProvider(process.env, { role });
console.log(`answer-finder eval: ${llm.chatModel} (${role}), ${selected.length} questions x ${runs} run(s)`);

let correct = 0;
let total = 0;
for (const item of selected) {
  const { page, title } = PAGES[item.page];
  for (let run = 1; run <= runs; run += 1) {
    const started = Date.now();
    let answer: string | null = null;
    let failure = '';
    try {
      const [entry] = await findMissingAnswers(llm, page, title, [{ question: item.question, answer: null, kind: 'question' }]);
      answer = entry.answer;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    const ok = failure === '' && (item.expect === null ? answer === null : (answer ?? '').toLowerCase().includes(item.expect));
    correct += ok ? 1 : 0;
    total += 1;
    const kind = item.expect === null ? 'not-on-page' : 'on-page';
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${kind.padEnd(11)} ${JSON.stringify(failure || answer).padEnd(28)} ${Math.round((Date.now() - started) / 1000)}s  ${item.question}`,
    );
  }
}
console.log(`score: ${correct}/${total}`);

/**
 * Measures the capture page analysis (analysePage in src/capture.ts) against a real model, so two
 * models can be compared on the same pages. Nothing is stored: only the model call and the parse run.
 *
 * Each case checks what has gone wrong in real captures: the page type (a forum thread read as the
 * promoter's page), the entry URL (the thread stored instead of the promoter's link), and the prize
 * description (the full prize cut to its headline).
 *
 * Run: npm run eval:capture --workspace comperflow-workers [-- <model id>] [runs] [case filter]
 * The model defaults to CAPTURE_MODEL, then LM_STUDIO_CHAT_MODEL. CAPTURE_MAX_TOKENS and
 * CAPTURE_TIMEOUT_MS apply as they do in capture-api. Needs LM Studio running with the model loaded.
 */
import { readFileSync } from 'node:fs';
import type { CapturedPage, CapturePageType } from '@comperflow/shared-models';
import { analysePage, resolveCaptureMaxTokens, resolveCaptureTimeoutMs } from '../src/capture';
import { createLlmProvider } from '../src/llm';

interface Case {
  readonly name: string;
  readonly page: CapturedPage;
  readonly pageType: CapturePageType;
  /** The first listing's entry URL must start with this. */
  readonly entryUrl: string;
  /** Lower-case words the first listing's prize description must all contain. */
  readonly prizeWords: readonly string[];
  /** Lower-case answers that must each be the answer of one of the first listing's entry questions. */
  readonly answers?: readonly string[];
  /** True when the page has no quiz, so the first listing must have no entry questions at all. */
  readonly noQuestions?: boolean;
  /** How many listings the page must produce (one entry page with several puzzles is one). */
  readonly listings?: number;
  /** Lower-case names no listing's title or promoter may contain, because the page never states them. */
  readonly invented?: readonly string[];
}

const fixture = (file: string): CapturedPage =>
  JSON.parse(readFileSync(new URL(`../specs/fixtures/${file}`, import.meta.url), 'utf8')) as CapturedPage;

const CASES: readonly Case[] = [
  {
    // The first post pastes Penguin's own copy word for word; the model has read it as Penguin's page.
    name: 'penguin',
    page: fixture('mse-penguin-how-lucky.json'),
    pageType: 'forum',
    entryUrl: 'https://www.penguin.co.uk/discover/articles/win-a-signed-copy-of-how-lucky-am-i',
    prizeWords: ['journal', 'plush', 'mug', 'notebook', 'print'],
  },
  {
    name: 'kindle',
    page: fixture('mse-kindle-books.json'),
    pageType: 'forum',
    entryUrl: 'https://gleam.io/GrZie/swoon-season-a-romance-book-giveaway',
    prizeWords: ['kindle'],
  },
  {
    name: 'rhs-glow',
    page: fixture('mse-rhs-wisley-glow.json'),
    pageType: 'forum',
    entryUrl: 'https://www.culturecalling.com/uk/special-offers/win-a-festive-night-out-at-rhs-glow-wisley',
    prizeWords: ['ticket'],
  },
  {
    name: 'tv-choice',
    page: fixture('mse-tv-choice-49.json'),
    pageType: 'forum',
    entryUrl: 'https://www.tvchoicemagazine.co.uk/competitions/latest-competitions/tv-choice-issue-49-2026',
    prizeWords: [],
    answers: ['the rapture', '1', 'seventies'],
    listings: 1,
  },
  {
    // Three puzzles answered on one Sun page, each answer written after a dash: one listing, three answers.
    name: 'sun-puzzles',
    page: fixture('mse-sun-puzzles.json'),
    pageType: 'forum',
    entryUrl: 'https://www.thesun.co.uk/fabulous/31220926/sun-puzzles-200-cash-prize-win',
    prizeWords: ['100', '50'],
    answers: ['rochelle humes', 'big zuu', 'purcell'],
    listings: 1,
  },
  {
    // No quiz: the poster's remark "the answer boxes were white on white" is a comment, not an answer.
    name: 'udiscover',
    page: fixture('mse-udiscover-vinyl.json'),
    pageType: 'forum',
    entryUrl: 'https://www.udiscovermusic.com/competitions/best-of-2026-giveaway',
    prizeWords: ['rubber soul', 'destroyer', 'live through this'],
    noQuestions: true,
    listings: 1,
  },
  {
    // One prize on six magazine websites, one bare link each: six listings, and no brand worked out from the addresses.
    name: 'beanbag-sites',
    page: fixture('mse-beanbag-sites.json'),
    pageType: 'forum',
    entryUrl: 'https://comps.womansownmagazine.co.uk/competition/ten_icon_beanbag_kids_cosy_combinations',
    prizeWords: ['beanbag'],
    answers: ['polystyrene beads'],
    listings: 6,
    invented: ['woman & home', 'woman and home'],
  },
  {
    // The promoter's own page: the entry URL is the page itself, and its links stay on its own site.
    name: 'skye',
    page: fixture('food-and-travel-skye.json'),
    pageType: 'competition',
    entryUrl: 'https://foodandtravel.com/offers-and-competitions/competition/win-a-cosy-wee-winter-break',
    prizeWords: ['two-night', 'breakfast', 'dinner', 'cookery class'],
  },
];

const model = process.argv[2] || process.env['CAPTURE_MODEL']?.trim() || undefined;
const runs = Number.parseInt(process.argv[3] ?? '1', 10) || 1;
const filter = (process.argv[4] ?? '').toLowerCase();
const selected = CASES.filter((item) => filter === '' || item.name.includes(filter));
const llm = createLlmProvider(process.env, model ? { chatModel: model } : {});
const maxTokens = resolveCaptureMaxTokens();
const timeoutMs = resolveCaptureTimeoutMs();

console.log(
  `capture eval: ${llm.chatModel}, ${maxTokens} tokens, ${timeoutMs / 1000} s, ${selected.length} pages x ${runs} run(s)`,
);

let passed = 0;
let total = 0;
let seconds = 0;
for (const item of selected) {
  for (let run = 1; run <= runs; run += 1) {
    const started = Date.now();
    const problems: string[] = [];
    let summary = '';
    try {
      const analysis = await analysePage(item.page, llm, { maxTokens, timeoutMs });
      const first = analysis.competitions[0];
      if (analysis.pageType !== item.pageType) {
        problems.push(`pageType ${analysis.pageType}, expected ${item.pageType}`);
      }
      if (!first) {
        problems.push('no listing');
      } else {
        if (!first.url.startsWith(item.entryUrl)) {
          problems.push(`entry URL ${first.url}`);
        }
        if (item.listings !== undefined && analysis.competitions.length !== item.listings) {
          problems.push(`${analysis.competitions.length} listings, expected ${item.listings}`);
        }
        if (item.noQuestions && first.entryQuestions.length > 0) {
          problems.push(`expected no entry questions, got ${JSON.stringify(first.entryQuestions)}`);
        }
        const given = first.entryQuestions.map((entry) => (entry.answer ?? '').toLowerCase());
        const missingAnswers = (item.answers ?? []).filter((answer) => !given.some((value) => value.includes(answer)));
        if (missingAnswers.length > 0) {
          problems.push(`answers lack ${missingAnswers.join(', ')}: ${JSON.stringify(first.entryQuestions)}`);
        }
        const guessed = analysis.competitions.flatMap((listing) =>
          (item.invented ?? []).filter((name) => `${listing.title} ${listing.promoter ?? ''}`.toLowerCase().includes(name)),
        );
        if (guessed.length > 0) {
          problems.push(`invented ${[...new Set(guessed)].join(', ')}`);
        }
        const prize = (first.prizeDescription ?? '').toLowerCase();
        const missing = item.prizeWords.filter((word) => !prize.includes(word));
        if (missing.length > 0) {
          problems.push(`prize lacks ${missing.join(', ')}: ${JSON.stringify(first.prizeDescription)}`);
        }
      }
      summary =
        `${analysis.pageType}, ${analysis.competitions.length} listing(s), signals: ${analysis.forumSignals.length}` +
        `\n      reason: ${analysis.reason}` +
        (first
          ? `\n      prize: ${first.prizeDescription ?? 'null'}\n      description: ${first.description || '(empty)'}` +
            `\n      answers: ${first.entryQuestions.map((entry) => `${entry.question ?? '?'} = ${entry.answer ?? '?'}`).join('; ') || '(none)'}`
          : '');
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
    const elapsed = Math.round((Date.now() - started) / 1000);
    seconds += elapsed;
    total += 1;
    passed += problems.length === 0 ? 1 : 0;
    console.log(`${problems.length === 0 ? 'PASS' : 'FAIL'}  ${item.name.padEnd(10)} ${String(elapsed).padStart(4)}s  ${summary}`);
    for (const problem of problems) {
      console.log(`      - ${problem}`);
    }
  }
}

console.log(`score: ${passed}/${total}, ${total > 0 ? Math.round(seconds / total) : 0} s per page`);

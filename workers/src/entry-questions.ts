/**
 * Entry questions: the quiz questions, answers and tie-breakers a competition asks.
 *
 * What it is for: one definition shared by the capture schema (what the model
 * may return), the prompt rules (how it should fill the list) and the parser (how
 * the reply is validated).
 * The database applies the same rules in competition_questions_normalise.
 *
 * Nothing here is trusted: every item is checked and clamped, and anything that
 * does not fit is dropped rather than coerced.
 */
import {
  MAX_ENTRY_QUESTIONS,
  MAX_ENTRY_TEXT_CHARS,
  type EntryQuestion,
  type EntryQuestionKind,
} from '@comperflow/shared-models';
import type { JsonSchema } from './llm-types';
import { EXAMPLE_ANSWER, isCopiedExample } from './prompt-examples';

const ENTRY_QUESTION_KINDS: readonly EntryQuestionKind[] = ['question', 'tiebreaker'];

/** JSON schema for the list. Every property is required so the model must answer (null is allowed). */
export const ENTRY_QUESTIONS_SCHEMA: JsonSchema = {
  type: 'array',
  maxItems: MAX_ENTRY_QUESTIONS,
  items: {
    type: 'object',
    properties: {
      question: { type: ['string', 'null'] },
      answer: { type: ['string', 'null'] },
      kind: { type: 'string', enum: ENTRY_QUESTION_KINDS },
    },
    required: ['question', 'answer', 'kind'],
    additionalProperties: false,
  },
};

/**
 * Questions the prompt rules use as examples. A small model sometimes copies one into its reply
 * when the page has no quiz; dropCopiedExampleQuestions removes those.
 */
const EXAMPLE_PLANET = 'Which planet is closest to the Sun?';
const EXAMPLE_PARIS = 'Is Paris the capital of France?';
const EXAMPLE_COLOUR = 'Which colour is the car?';
export const PROMPT_EXAMPLE_QUESTIONS: readonly string[] = [EXAMPLE_PLANET, EXAMPLE_PARIS, EXAMPLE_COLOUR];

/** Prompt rules for the list. Appended to the capture prompt with the other extra-field rules. */
export const ENTRY_QUESTIONS_PROMPT_RULES = `- entryQuestions lists every quiz or skill question an entrant must answer to enter, in the order the page shows them (at most ${MAX_ENTRY_QUESTIONS}). Use [] when the page asks none.
  A quiz question has a factually correct answer that the entrant must know or work out ("${EXAMPLE_PLANET}", "${EXAMPLE_PARIS}"). Only those, and tie-breakers, go in entryQuestions.
  A question about the entrant themselves has no correct answer: every honest entrant may answer it either way. That is a form field, never a quiz question, even when it is worded as a question
  and shown as a tick-box or as Yes / No radio buttons, and even when the page also has a real quiz question next to it. Never put these in entryQuestions:
  - eligibility or status: "Are you over 18 and a UK resident?", "I confirm I am 18 or over", "Do you live in the UK?". Put what they state in minAge and eligibility instead.
  - agreeing to terms, rules or a privacy policy: "I accept the terms and conditions".
  - marketing or contact consent and newsletter choices: "Would you like to receive our newsletter?", "Brand would like to contact you about offers", "Keep me updated".
  - personal details and survey questions: name, email, postcode, "How did you hear about us?".
  - follow, share or subscribe actions. Those belong in entryRequirements when they are needed to enter.
  A page often has only form fields and no quiz. Then entryQuestions is [].
  Each item has question, answer and kind.
  - question is the question copied as written, with the wording and punctuation left as they are. When the page lists answer options, put them in the same string after the question,
    for example "${EXAMPLE_COLOUR} Options: Red / Blue / Green". Leave markers such as emojis out of the options. Use null when only the answer is known.
  - answer is the correct answer, copied as the option text without any marker. Pages mark the correct answer in many ways, so infer it from the cues the page gives:
    emojis or ticks beside one option, one option in bold, a note such as "correct answer" or "this one", the poster saying which they picked, or other emphasis.
    Also fill it when the page states it ("Answer: X").
    The answer may also sit in the page's own prose, with no label or marker. Before using null, read the rest of the page text (description, prize details, terms) for a sentence that directly answers the question.
    For instance, a question asking which river a hotel stands beside is answered by a description line saying the hotel "sits on the banks of the" river it names. Copy the answer's words from the page.
    Use the answer only when the page text itself gives it. Never answer from your own general knowledge, even when you are certain, and never guess or infer something the page does not say. When the page text does not give the answer, use null.
    A forum post may give the answer without the question: then fill answer and leave question null. Never put an "Answer: ..." line in question.
    Posters write such a line in many ways: "Answer: X", "Answer- X", "Answer - X", "Ans: X", "A: X", "Answers: X, Y", in bold, in a quote or spoiler block, or with the answer on the next line.
    Each of these is an answer the entrant must give, even though the question is not on the page: always return it as an item with question null and only the answer text: no label, no ** or other markup, and never copy the answer into question.
    A line listing several answers for several questions ("Answers: X, Y") becomes one item per answer, in order. Do not return [] when the post states an answer.
    A post may also list each puzzle or question by name with the poster's answer after a dash or colon, with no "answer" label, one per line:
    "£100 CROSSWORD- WORD", "Sudoku: 1", "Wordsearch – **WORD**". Each line is one item: question is the puzzle's name as written (with its prize),
    answer is the text after the dash or colon, without ** or other markup. The text after the dash is always the answer, never the question:
    "£300 Prize Crossword - **WORD**" gives {"question": "£300 Prize Crossword", "answer": "WORD", "kind": "question"}.
    The answer is never part of the competition's title, prize or description.
    Not every line that mentions an answer is one. A poster's remark about entering is a comment, not an answer, even when it contains the word
    "answer": "the answer fields were hard to see on my phone", "had to scroll down to find the form", "took me two goes to submit".
    The test is what the line gives the entrant: an answer is the text to type or the option to pick ("I put X", "I went with c) Blue" give X and
    c) Blue), never a description of the form or of what happened. When a post has no quiz, entryQuestions is [] whatever its remarks say.
    Example: a post containing the line "**Answer- ${EXAMPLE_ANSWER}**" (or "Answer-" with "${EXAMPLE_ANSWER}" on the next line) gives {"question": null, "answer": "${EXAMPLE_ANSWER}", "kind": "question"}. It never gives {"question": "${EXAMPLE_ANSWER}", "answer": "${EXAMPLE_ANSWER}"}: the question field holds only a question the page actually asks.
    Do this for a post's own competition only: an answer in another poster's competition belongs to that competition's item.
  - kind is "tiebreaker" only when the page asks for a deciding sentence such as "Complete the sentence in 15 words or fewer". A quiz question, including an answer stated without its question, is "question". Give a tie-breaker an answer only when the page gives one.
  - Buttons and status words on the page, such as "Entered", "Skipped", "Next" or "Submit", are page controls. They are not questions and not answers: never put them in entryQuestions.`;

/**
 * Removes items whose question is one of the prompt's own examples and does not appear in the
 * page text, and answer-only items whose answer is the prompt's example answer when the page
 * never says it. A page that really asks the same question, or gives that answer, keeps it.
 */
export function dropCopiedExampleQuestions(questions: readonly EntryQuestion[], pageText: string): EntryQuestion[] {
  const examples = new Set(PROMPT_EXAMPLE_QUESTIONS.map(questionKey));
  const haystack = ` ${pageText.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  return questions.filter((item) => {
    if (item.question === null) {
      return !isCopiedExample(item.answer, [EXAMPLE_ANSWER], pageText);
    }
    const key = questionKey(item.question);
    return !examples.has(key) || haystack.includes(` ${key} `);
  });
}

/** Validates a model or request value into a clean list: trimmed, de-duplicated, capped. */
export function parseEntryQuestions(value: unknown): EntryQuestion[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: EntryQuestion[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      continue;
    }
    const record = raw as Record<string, unknown>;
    let question = toText(record['question']);
    let answer = toText(record['answer']);
    // Forum posts often give only "Answer: X". Never let that line sit in the question field.
    const answerLine = question ? /^answers?\s*[:\-–]\s*(.+)$/i.exec(question) : null;
    if (answerLine) {
      answer = answer ?? toText(answerLine[1]);
      question = null;
    }
    if (question === null && answer === null) {
      continue;
    }
    if (question !== null) {
      const key = questionKey(question);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }
    out.push({ question, answer, kind: record['kind'] === 'tiebreaker' ? 'tiebreaker' : 'question' });
    if (out.length >= MAX_ENTRY_QUESTIONS) {
      break;
    }
  }
  return out;
}

function toText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed.slice(0, MAX_ENTRY_TEXT_CHARS);
}

/** Matching key as in the database: lower-case words, ignoring a trailing "Options: ...". */
function questionKey(question: string): string {
  return question
    .replace(/\s*options:[\s\S]*$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

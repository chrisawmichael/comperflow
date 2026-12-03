import {
  MAX_ENTRY_QUESTIONS,
  type EntryQuestion,
  type EntryQuestionKind,
} from '@comperflow/shared-models';

/** One editable row: all strings, so inputs bind directly. */
export interface DraftQuestion {
  readonly kind: EntryQuestionKind;
  readonly question: string;
  readonly answer: string;
}

export const ENTRY_QUESTION_KINDS: readonly { value: EntryQuestionKind; label: string }[] = [
  { value: 'question', label: 'Question' },
  { value: 'tiebreaker', label: 'Tie-breaker' },
];

export function draftQuestions(questions: readonly EntryQuestion[]): readonly DraftQuestion[] {
  return questions.map((entry) => ({
    kind: entry.kind,
    question: entry.question ?? '',
    answer: entry.answer ?? '',
  }));
}

/** Trims each row and drops rows with neither a question nor an answer. */
export function questionsFromDraft(rows: readonly DraftQuestion[]): readonly EntryQuestion[] {
  return rows
    .map((row) => ({
      kind: row.kind,
      question: row.question.trim() || null,
      answer: row.answer.trim() || null,
    }))
    .filter((entry) => entry.question !== null || entry.answer !== null);
}

export function canAddQuestion(rows: readonly DraftQuestion[]): boolean {
  return rows.length < MAX_ENTRY_QUESTIONS;
}

export function addQuestion(rows: readonly DraftQuestion[]): readonly DraftQuestion[] {
  return canAddQuestion(rows) ? [...rows, { kind: 'question', question: '', answer: '' }] : rows;
}

export function removeQuestion(rows: readonly DraftQuestion[], index: number): readonly DraftQuestion[] {
  return rows.filter((_, position) => position !== index);
}

/** Moves a row by `offset` places (-1 up, +1 down); out-of-range moves leave the list unchanged. */
export function moveQuestion(
  rows: readonly DraftQuestion[],
  index: number,
  offset: number,
): readonly DraftQuestion[] {
  const target = index + offset;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) {
    return rows;
  }
  const next = [...rows];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function updateQuestion(
  rows: readonly DraftQuestion[],
  index: number,
  patch: Partial<DraftQuestion>,
): readonly DraftQuestion[] {
  return rows.map((row, position) => (position === index ? { ...row, ...patch } : row));
}

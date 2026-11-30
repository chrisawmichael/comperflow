/**
 * Crossword competitions: entrants email the solved grid, and a forum post lists the solutions
 * as numbered ACROSS and DOWN lines. The capture keeps those solutions in the listing
 * description (they are not quiz questions). The detection is plain code, not the model, so a
 * small model cannot drop or invent an answer.
 */
import { isMailtoUrl } from '@comp-pulse/ingest-core';

/** Longest listing description: one sentence from the model plus a crossword answer list. */
export const MAX_DESCRIPTION_CHARS = 1200;
/** Longest description the model's own sentence may have. */
export const MAX_MODEL_DESCRIPTION_CHARS = 240;

/** A heading line: "ACROSS", "Down:", "**ACROSS**". */
const HEADING = /^[*_\s]*(across|down)\s*[:.]?[*_\s]*$/i;
/** An entry line: "06. POMPADOUR", "1) JOULE", "9 IN GOOD HEALTH". Clues after the number stay with the answer. */
const ENTRY = /^[*_\s]*(\d{1,2})\s*[.):\-–]?\s+([^\s*_].*?)[*_\s]*$/;
const MIN_ENTRIES = 2;

export interface CrosswordList {
  readonly direction: 'Across' | 'Down';
  readonly entries: readonly { readonly number: number; readonly solution: string }[];
}

/** One crossword found in the page text: where it sits and the lists it holds. */
export interface CrosswordBlock {
  /** Offset of the first heading. */
  readonly start: number;
  /** Offset just after the last entry. */
  readonly end: number;
  readonly lists: readonly CrosswordList[];
}

/** Finds each run of numbered ACROSS / DOWN solution lists, in page order. */
export function findCrosswords(text: string): CrosswordBlock[] {
  const lines: { text: string; start: number; end: number }[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    lines.push({ text: line, start: offset, end: offset + line.length });
    offset += line.length + 1;
  }
  const blocks: CrosswordBlock[] = [];
  let lists: CrosswordList[] = [];
  let blockStart = 0;
  let blockEnd = 0;
  let lastEntryLine = -1;
  const flush = (): void => {
    if (lists.length > 0) {
      blocks.push({ start: blockStart, end: blockEnd, lists });
    }
    lists = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const heading = HEADING.exec(lines[i].text);
    if (!heading) {
      continue;
    }
    const entries: { number: number; solution: string }[] = [];
    let j = i + 1;
    let last = i;
    // Blank lines between entries are allowed: the page text separates paragraphs with them.
    for (; j < lines.length; j += 1) {
      if (lines[j].text.trim() === '') {
        continue;
      }
      const entry = ENTRY.exec(lines[j].text);
      if (!entry) {
        break;
      }
      entries.push({ number: Number(entry[1]), solution: entry[2].replace(/\s+/g, ' ').trim() });
      last = j;
    }
    if (entries.length < MIN_ENTRIES) {
      continue;
    }
    // A list that does not follow the previous one directly starts a new crossword.
    if (lists.length > 0 && lines.slice(lastEntryLine + 1, i).some((l) => l.text.trim() !== '')) {
      flush();
    }
    if (lists.length === 0) {
      blockStart = lines[i].start;
    }
    lists.push({ direction: heading[1].toLowerCase() === 'across' ? 'Across' : 'Down', entries });
    blockEnd = lines[last].end;
    lastEntryLine = last;
    i = last;
  }
  flush();
  return blocks;
}

/**
 * One answer per line, a heading per list and a blank line between lists, so the apps can show
 * the grid as the page did ("Across\n6 POMPADOUR\n8 CHORE\n\nDown\n1 JOULE").
 */
export function formatAnswers(block: CrosswordBlock): string {
  return block.lists
    .map((list) => [list.direction, ...list.entries.map((e) => `${e.number} ${e.solution}`)].join('\n'))
    .join('\n\n');
}

/** The text a competition's own entry details live in: from the end of this crossword to the start of the next. */
function segmentAfter(text: string, blocks: readonly CrosswordBlock[], index: number): string {
  const end = index + 1 < blocks.length ? blocks[index + 1].start : text.length;
  return text.slice(blocks[index].end, end);
}

/** The email address and subject of a mailto link, lower-cased for matching. */
function mailtoParts(url: string): { address: string; subject: string } {
  const body = url.trim().replace(/^mailto:/i, '');
  const at = body.indexOf('?');
  const address = (at === -1 ? body : body.slice(0, at)).toLowerCase();
  let subject = '';
  const match = /[?&]subject=([^&]*)/i.exec(body);
  if (match) {
    try {
      subject = decodeURIComponent(match[1].replace(/\+/g, ' ')).toLowerCase();
    } catch {
      subject = '';
    }
  }
  return { address, subject };
}

/**
 * Which listing a crossword belongs to.
 *  - A page with one listing and one crossword: that listing.
 *  - Otherwise a crossword belongs to the listing whose email entry address appears in the text
 *    after the crossword and before the next one (a post gives its entry instructions after its
 *    solutions). When several listings share that address, the one whose subject also appears wins.
 *  - A crossword that no listing claims is not attached. Guessing would put one competition's
 *    answers on another's listing.
 */
export function crosswordOwner(
  text: string,
  blocks: readonly CrosswordBlock[],
  index: number,
  urls: readonly string[],
): number | null {
  if (urls.length === 1 && blocks.length === 1) {
    return 0;
  }
  const segment = segmentAfter(text, blocks, index).toLowerCase();
  let found: number | null = null;
  let foundWithSubject = false;
  urls.forEach((url, position) => {
    if (!isMailtoUrl(url)) {
      return;
    }
    const { address, subject } = mailtoParts(url);
    if (!address || !segment.includes(address)) {
      return;
    }
    const subjectMatches = subject !== '' && segment.replace(/\s+/g, ' ').includes(subject);
    if (found === null || (subjectMatches && !foundWithSubject)) {
      found = position;
      foundWithSubject = subjectMatches;
    }
  });
  return found;
}

export interface AppendedAnswers {
  readonly description: string;
  /** True when the answer list was cut to fit the description limit. */
  readonly truncated: boolean;
}

/** Appends an answer list after a blank line, cutting at a whole answer line when it will not fit. */
export function appendAnswers(description: string, answers: string): AppendedAnswers {
  const lead = description.trim();
  const joined = lead ? `${lead}\n\n${answers}` : answers;
  if (joined.length <= MAX_DESCRIPTION_CHARS) {
    return { description: joined, truncated: false };
  }
  const room = joined.slice(0, MAX_DESCRIPTION_CHARS + 1);
  const cut = room.lastIndexOf('\n');
  return { description: (cut > lead.length ? room.slice(0, cut) : room.slice(0, MAX_DESCRIPTION_CHARS)).trimEnd(), truncated: true };
}

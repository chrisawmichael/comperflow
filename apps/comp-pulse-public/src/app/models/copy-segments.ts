import { isMailtoLink } from '@comp-pulse/shared-models';
/** What a copy icon copies, and the name screen readers hear ("Copy email address"). */
export interface CopyTarget {
  readonly value: string;
  readonly label: 'email address' | 'subject' | 'answers';
}
/** A run of description text, optionally followed by a copy icon. */
export interface DescriptionSegment {
  readonly text: string;
  readonly copy?: CopyTarget;
}
/**
 * The crossword answer list the capture appends: a line that is just "Across" or "Down",
 * at the start of the text or after a line break, up to the end of the description.
 */
const ANSWERS_START = /(^|\n)(Across|Down)\n/;
/**
 * Splits a description so a copy icon can sit right after the email address, the subject and
 * the crossword answers' first heading. Email address and subject come from a mailto: entry
 * link and get an icon only where the description mentions them. The answers icon copies the
 * whole Across and Down block with its line breaks, so it pastes into an email as laid out.
 */
export function descriptionSegments(description: string, url: string): DescriptionSegment[] {
  const answers = ANSWERS_START.exec(description);
  const answersStart = answers ? answers.index + answers[1].length : description.length;
  const lead = description.slice(0, answersStart);
  const segments: DescriptionSegment[] = [];
  const marks = mailtoMarks(lead, url);
  let at = 0;
  for (const mark of marks) {
    segments.push({ text: lead.slice(at, mark.end), copy: mark.copy });
    at = mark.end;
  }
  if (answers) {
    const heading = answers[2];
    const block = description.slice(answersStart).trim();
    segments.push({ text: lead.slice(at) + heading, copy: { value: block, label: 'answers' } });
    segments.push({ text: description.slice(answersStart + heading.length) });
  } else {
    segments.push({ text: lead.slice(at) });
  }
  return segments.filter((segment) => segment.text !== '' || segment.copy);
}
/** Where the mailto address and subject end in the text, in text order. */
function mailtoMarks(text: string, url: string): { end: number; copy: CopyTarget }[] {
  if (!isMailtoLink(url)) {
    return [];
  }
  const { address, subject } = mailtoParts(url);
  const lower = text.toLowerCase();
  const marks: { end: number; copy: CopyTarget }[] = [];
  const addressAt = address ? lower.indexOf(address.toLowerCase()) : -1;
  if (addressAt !== -1) {
    marks.push({ end: addressAt + address.length, copy: { value: address, label: 'email address' } });
  }
  const subjectAt = subject ? lower.indexOf(subject.toLowerCase()) : -1;
  // A subject inside the address (or the address inside the subject) would split one word twice.
  const overlaps = addressAt !== -1 && subjectAt < addressAt + address.length && addressAt < subjectAt + subject.length;
  if (subjectAt !== -1 && !overlaps) {
    marks.push({ end: subjectAt + subject.length, copy: { value: subject, label: 'subject' } });
  }
  return marks.sort((a, b) => a.end - b.end);
}
function mailtoParts(url: string): { address: string; subject: string } {
  const body = url.trim().replace(/^mailto:/i, '');
  const query = body.indexOf('?');
  const address = safeDecode(query === -1 ? body : body.slice(0, query)).trim();
  const match = /[?&]subject=([^&]*)/i.exec(body);
  const subject = match ? safeDecode(match[1].replace(/\+/g, ' ')).trim() : '';
  return { address, subject };
}
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

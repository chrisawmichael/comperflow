/**
 * The "extra" listing fields the capture model fills in beyond title, prize and
 * dates: how to enter, eligibility and entry requirements.
 *
 * What it is for: one definition shared by the capture schema (what the model
 * may return), the prompt rules (how it should fill them) and the parser (how
 * the reply is validated). capture.ts spreads these into its own schema and
 * calls `parseDraftExtras` for every item the model returns.
 *
 * Nothing here is trusted: every value is checked and clamped, and anything
 * that does not fit becomes null rather than being coerced.
 */
import { COMPETITION_TYPE_SLUGS, type ExtractedCompetitionDraft } from '@comp-pulse/shared-models';
import type { JsonSchema } from './llm-types';
import { ENTRY_QUESTIONS_PROMPT_RULES, ENTRY_QUESTIONS_SCHEMA, parseEntryQuestions } from './entry-questions';
import { toIsoDate } from './extract';
import { EXAMPLE_REQUIREMENT } from './prompt-examples';

const MAX_REQUIREMENTS = 8;
const MAX_REQUIREMENT_CHARS = 120;

/** JSON-schema properties for the extra fields. Merged into the capture item schema. */
export const DRAFT_EXTRA_PROPERTIES: Readonly<Record<string, JsonSchema>> = {
  competitionType: { type: ['string', 'null'], enum: [...COMPETITION_TYPE_SLUGS, null] },
  startDate: { type: ['string', 'null'] },
  drawDate: { type: ['string', 'null'] },
  winnersCount: { type: ['integer', 'null'] },
  minAge: { type: ['integer', 'null'] },
  eligibility: { type: ['string', 'null'] },
  purchaseRequired: { type: ['boolean', 'null'] },
  accountRequired: { type: ['boolean', 'null'] },
  entryRequirements: { type: 'array', items: { type: 'string' } },
  termsUrl: { type: ['string', 'null'] },
  entryQuestions: ENTRY_QUESTIONS_SCHEMA,
};

/** Every extra field is required in the schema so the model must answer (null is allowed). */
export const DRAFT_EXTRA_REQUIRED: readonly string[] = Object.keys(DRAFT_EXTRA_PROPERTIES);

/** Prompt rules describing how to fill the extra fields. Appended to the capture prompt. */
export const DRAFT_EXTRA_PROMPT_RULES = `- competitionType: how people enter. One of ${COMPETITION_TYPE_SLUGS.join(', ')}, or null if unclear.
  Use "simple-form" for a plain entry form on the promoter's own site, and also when the entry link goes to an ordinary web page and the page names no other way to enter
  (a forum post tagged "Website" is entered this way). Use "gleam" or "rafflecopter" when that widget is used,
  a social slug (facebook, instagram, twitter, tiktok, youtube) when entry is by following, commenting or sharing there,
  "email" or "text-to-win" for entry by email or SMS (a forum post tagged "Email" is entered by email), "instant-win" for instant-win games, "creative" for photo, caption or video contests.
  Use "other" only for a way to enter that the page names and that is not in this list (for example by phone). When the page does not say how to enter, use null, never "other".
- startDate is the ISO date (YYYY-MM-DD) the competition opens, or null when not stated.
- drawDate is the ISO date (YYYY-MM-DD) the winner is drawn or announced, or null when not stated. Never copy the closing date into it.
- winnersCount is the number of winners as an integer, or null when not stated.
- minAge is the minimum entrant age in years (for example 18), or null when not stated.
- eligibility is who may enter, copied briefly (for example "UK residents only"), or null when not stated.
- purchaseRequired is true when a purchase is needed to enter, false when the page says no purchase is necessary or entry is free, null when not stated.
- accountRequired is true when entrants must register or log in, false when not, null when not stated.
- entryRequirements lists every action needed to enter, one item per action, as short phrases (for example "${EXAMPLE_REQUIREMENT}", "Tag a friend in the comments").
  Copy the steps of a "How to enter", "To enter" or "Entry requirements" block in the page's order, keeping the words that make a step doable ("Tag a friend in the comments", not "Tag a friend").
  Include a bonus or extra entry (such as "Share this post to your Story and tag us") as its own item, even when it is unnumbered, sits below the numbered steps or offers one more chance rather than the main entry.
  Use [] when none are stated.
- termsUrl is a link to the terms and conditions when the page gives one, otherwise null.
${ENTRY_QUESTIONS_PROMPT_RULES}`;

type DraftExtras = Pick<
  ExtractedCompetitionDraft,
  | 'competitionType'
  | 'startDate'
  | 'drawDate'
  | 'winnersCount'
  | 'minAge'
  | 'eligibility'
  | 'purchaseRequired'
  | 'accountRequired'
  | 'entryRequirements'
  | 'termsUrl'
  | 'entryQuestions'
>;

/** Validates the extra fields of one model item. Unknown or malformed values become null. */
export function parseDraftExtras(record: Record<string, unknown>): DraftExtras {
  return {
    competitionType: toCompetitionType(record['competitionType']),
    startDate: toIsoDate(record['startDate']),
    drawDate: toIsoDate(record['drawDate']),
    winnersCount: toBoundedInt(record['winnersCount'], 1, 100_000),
    minAge: toBoundedInt(record['minAge'], 1, 120),
    eligibility: toShortText(record['eligibility'], 200),
    purchaseRequired: typeof record['purchaseRequired'] === 'boolean' ? record['purchaseRequired'] : null,
    accountRequired: typeof record['accountRequired'] === 'boolean' ? record['accountRequired'] : null,
    entryRequirements: toRequirements(record['entryRequirements']),
    termsUrl: toHttpUrl(record['termsUrl']),
    entryQuestions: parseEntryQuestions(record['entryQuestions']),
  };
}

function toCompetitionType(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const slug = value.trim().toLowerCase();
  return (COMPETITION_TYPE_SLUGS as readonly string[]).includes(slug) ? slug : null;
}

export function toBoundedInt(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

export function toShortText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed.slice(0, max);
}

export function toRequirements(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: string[] = [];
  for (const item of value) {
    const text = toShortText(item, MAX_REQUIREMENT_CHARS);
    if (text && !out.includes(text)) {
      out.push(text);
    }
    if (out.length >= MAX_REQUIREMENTS) {
      break;
    }
  }
  return out;
}

function toHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed.slice(0, 2000) : null;
}

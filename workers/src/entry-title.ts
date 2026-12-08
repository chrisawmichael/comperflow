/**
 * Reads the title an entry page gives itself.
 *
 * A forum post often lists several entry links under one headline: the same prize run on several
 * of a publisher's websites, each with its own form and draw. The capture model only sees the post,
 * so every one of those listings gets the headline as its title. The entry page's own title (its
 * og:title, else its <title>) is what tells them apart.
 */
import { fetchPublicText } from './safe-fetch';

export type EntryTitleFetch = (url: string) => Promise<{ readonly contentType: string; readonly text: string }>;

/** Longest a read may take; the capture already has the listing and only wants a better name. */
export const ENTRY_TITLE_TIMEOUT_MS = 20_000;
/** A page title shorter than this is a site name or a placeholder, not the name of a competition. */
const MIN_TITLE_CHARS = 8;
const MAX_TITLE_CHARS = 300;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  pound: '£',
  hellip: '…',
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function clean(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  const text = decodeEntities(value).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS);
  return text.length >= MIN_TITLE_CHARS ? text : null;
}

/** The content of a <meta> tag whose property or name is `key`, in either attribute order. */
function metaContent(html: string, key: string): string | undefined {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (name?.toLowerCase() === key) {
      return /\bcontent\s*=\s*"([^"]*)"/i.exec(tag)?.[1] ?? /\bcontent\s*=\s*'([^']*)'/i.exec(tag)?.[1];
    }
  }
  return undefined;
}

/**
 * Some sites cut the competition name short in their titles ("Win Ten icon beanbag kids cosy
 * combinati... | Woman's Own Magazine"). When the page's first heading starts with the cut-off part,
 * the heading's full text replaces it.
 */
function expandCutOffName(title: string, html: string): string {
  const cut = /^(.+?)(?:\.\.\.|…)(.*)$/.exec(title);
  const heading = clean(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, ' '));
  if (!cut || !heading || !heading.toLowerCase().startsWith(cut[1].trim().toLowerCase())) {
    return title;
  }
  return `${heading}${cut[2]}`.slice(0, MAX_TITLE_CHARS);
}

/** og:title, then twitter:title, then <title>. Null when none gives a usable name. */
export function extractPageTitle(html: string): string | null {
  const title =
    clean(metaContent(html, 'og:title')) ??
    clean(metaContent(html, 'twitter:title')) ??
    clean(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]);
  return title === null ? null : expandCutOffName(title, html);
}

/** The entry page's own title, or null when it cannot be read or has none. Never throws. */
export async function readEntryPageTitle(
  url: string,
  fetchPage: EntryTitleFetch = (target) => fetchPublicText(target, { timeoutMs: ENTRY_TITLE_TIMEOUT_MS }),
): Promise<string | null> {
  try {
    const page = await fetchPage(url);
    return page.contentType === 'text/html' ? extractPageTitle(page.text) : null;
  } catch {
    return null;
  }
}

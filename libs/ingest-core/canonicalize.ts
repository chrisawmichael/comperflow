import { createHash } from 'node:crypto';
import { isMailtoLink, parseMailto } from '@comp-pulse/shared-models';

/**
 * Query parameters that never change which competition a URL points at.
 * Anything matching `utm_*` is dropped as well, so new analytics vendors do
 * not require a code change.
 */
export const TRACKING_PARAMS: ReadonlySet<string> = new Set([
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'msclkid',
  'twclid',
  'ttclid',
  'yclid',
  'igshid',
  'epik',
  'srsltid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'referral',
  'referrer',
  'affiliate',
  'affiliate_id',
  'aff_id',
  'aff',
  'source',
  'src',
  'campaign',
  'campaign_id',
  'cmpid',
  'pk_campaign',
  'pk_kwd',
  'mtm_campaign',
  'mtm_source',
  'mtm_medium',
  'vero_id',
  'vero_conv',
  'oly_enc_id',
  'rb_clickid',
  'wickedid',
  'irclickid',
  'trk',
  'trkcampaign',
  's_cid',
  'at_medium',
  'at_campaign',
  'intcmp',
  'ito',
  'ecid',
  '_ga',
  '_gl',
]);

const DEFAULT_PORTS: Readonly<Record<string, string>> = {
  'http:': '80',
  'https:': '443',
};

const GENERIC_TITLE_NOISE = new Set([
  'win',
  'wins',
  'winning',
  'competition',
  'competitions',
  'prize',
  'prizes',
  'giveaway',
  'free',
  'enter',
  'entry',
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'to',
  'in',
  'for',
  'with',
]);

export function isTrackingParam(key: string): boolean {
  const normalized = key.toLowerCase();
  return normalized.startsWith('utm_') || TRACKING_PARAMS.has(normalized);
}

/** One plain address: no list, no display name, no query. */
const EMAIL_ADDRESS = /^[^\s@<>,;?:%"()[\]\\]+@[^\s@<>,;?:%"()[\]\\]+\.[^\s@<>,;?:%"()[\]\\]+$/;

/** Percent-encodes everything except unreserved characters, so one subject has one spelling. */
function encodeSubject(subject: string): string {
  return [...Buffer.from(subject, 'utf8')]
    .map((byte) => {
      const char = String.fromCharCode(byte);
      return /[A-Za-z0-9\-_.~]/.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    })
    .join('');
}

/**
 * Canonical form of a mailto: entry link: `mailto:address[?subject=...]`. The address is
 * lower-cased. The subject is kept (it tells one week's email entry from the next) with its
 * whitespace collapsed and its spelling normalised; any other mailto field (body, cc) is dropped.
 * Mirrors canonicalize_url in the database.
 */
function canonicalizeMailto(raw: string): string {
  const parts = parseMailto(raw);
  if (!parts || !EMAIL_ADDRESS.test(parts.address)) {
    throw new Error(`Invalid URL: ${raw}`);
  }
  // parseMailto tolerates bad percent-encoding; a canonical link must not.
  const rawSubject = /[?&]subject=([^&#]*)/i.exec(raw)?.[1] ?? '';
  try {
    decodeURIComponent(rawSubject.replace(/\+/g, ' '));
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  const { address, subject } = parts;
  return `mailto:${address.toLowerCase()}${subject ? `?subject=${encodeSubject(subject)}` : ''}`;
}
function ensureScheme(raw: string): string {
  const trimmed = raw.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  if (scheme) {
    if (!/^https?$/i.test(scheme[1])) {
      throw new Error(`Unsupported URL protocol: ${scheme[1]}`);
    }
    return trimmed;
  }
  return `https://${trimmed}`;
}

/**
 * Reduces any raw entry URL (http, https or mailto) to a stable canonical form.
 * For web links:
 * lower-cased scheme/host, `www.` and default ports removed, fragment dropped,
 * tracking parameters deleted, remaining parameters sorted, trailing slash removed.
 */
export function canonicalizeUrl(raw: string): string {
  if (!raw || !raw.trim()) {
    throw new Error('Cannot canonicalize an empty URL');
  }

  if (isMailtoLink(raw)) {
    return canonicalizeMailto(raw);
  }
  let url: URL;
  try {
    url = new URL(ensureScheme(raw));
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${url.protocol}`);
  }

  // Never keep embedded credentials in a listing URL.
  url.username = '';
  url.password = '';
  url.hostname = url.hostname.replace(/\.$/, '').replace(/^www\./i, '');
  if (url.port === DEFAULT_PORTS[url.protocol]) {
    url.port = '';
  }

  url.hash = '';

  const kept: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      kept.push([key, value]);
    }
  }
  kept.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));

  const query = new URLSearchParams();
  for (const [key, value] of kept) {
    query.append(key, value);
  }

  let path = url.pathname.replace(/\/{2,}/g, '/');
  if (path.length > 1) {
    path = path.replace(/\/+$/, '');
  }
  if (!path) {
    path = '/';
  }

  const search = query.toString();
  return `${url.protocol}//${url.host}${path}${search ? `?${search}` : ''}`;
}

/**
 * The link as it should be stored and shown: the address the page publishes with analytics and
 * referral parameters removed. Unlike `canonicalizeUrl` this is not a dedup key, so it keeps the
 * page's own spelling as far as the URL parser allows (host case is normalised, the path, trailing
 * slash, non-tracking query parameters and the fragment stay). A `mailto:` link, or anything that
 * cannot be parsed, comes back unchanged.
 */
export function stripTrackingParams(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || isMailtoLink(trimmed)) {
    return trimmed;
  }
  let url: URL;
  try {
    url = new URL(ensureScheme(trimmed));
  } catch {
    return trimmed;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return trimmed;
  }

  const kept: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      kept.push([key, value]);
    }
  }
  if (kept.length === [...url.searchParams.keys()].length) {
    return trimmed;
  }

  const query = new URLSearchParams();
  for (const [key, value] of kept) {
    query.append(key, value);
  }
  url.search = query.toString();
  return url.href;
}

export function tryCanonicalizeUrl(raw: string): string | null {
  try {
    return canonicalizeUrl(raw);
  } catch {
    return null;
  }
}

/** SHA-256 of the canonical URL — the Tier 1 deterministic dedup key. */
export function hashCanonicalUrl(raw: string): string {
  return createHash('sha256').update(canonicalizeUrl(raw), 'utf8').digest('hex');
}

/**
 * Outbox file key of a draft: the hash of its canonical URL, so the same listing
 * queued twice is one entry. Throws like `canonicalizeUrl` when the URL is
 * unusable; capture drops such listings before they reach the outbox.
 */
export function draftOutboxKey(draft: { readonly url: string }): string {
  return hashCanonicalUrl(draft.url);
}

/** Strips filler words so titles from different sources compare fairly. */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((word) => word.length > 0 && !GENERIC_TITLE_NOISE.has(word))
    .join(' ')
    .trim();
}


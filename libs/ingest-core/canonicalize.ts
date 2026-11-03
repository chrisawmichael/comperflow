import { createHash } from 'node:crypto';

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
 * Reduces any raw entry URL to a stable canonical form:
 * lower-cased scheme/host, `www.` and default ports removed, fragment dropped,
 * tracking parameters deleted, remaining parameters sorted, trailing slash removed.
 */
export function canonicalizeUrl(raw: string): string {
  if (!raw || !raw.trim()) {
    throw new Error('Cannot canonicalize an empty URL');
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

/** Lower-cased, punctuation-free promoter key used by Tier 2 composite constraints. */
export function normalizePromoter(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[’']/g, '')
    .replace(/\b(limited|ltd|plc|llp|inc|co\.?|company|group|uk)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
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

/** The text embedded for Tier 3 semantic clustering. */
export function semanticText(promoter: string, title: string): string {
  return `${normalizePromoter(promoter)} ${normalizeTitle(title)}`.trim();
}

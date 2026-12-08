/**
 * Fetches a public web page for the terms reader without letting a user-supplied
 * URL reach internal services (SSRF).
 *
 * Every hop, including each redirect, is checked: http/https only, no embedded
 * credentials, ports 80 and 443 only, and every address the host resolves to
 * must be public. The connection is then pinned to the checked address so a DNS
 * answer that changes between the check and the connect cannot redirect it.
 * Name resolution and the single-hop transport are injectable so specs run offline.
 */
import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';

export type TermsFetchErrorKind = 'blocked' | 'unsupported' | 'failed';

/** `message` is safe to show to the administrator. */
export class TermsFetchError extends Error {
  constructor(
    readonly kind: TermsFetchErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'TermsFetchError';
  }
}

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

export interface HopRequest {
  readonly url: URL;
  /** The checked address to connect to. */
  readonly address: string;
  readonly family: 4 | 6;
  readonly signal: AbortSignal;
}

export interface HopResponse {
  readonly status: number;
  /** Header names are lower-case. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: AsyncIterable<Uint8Array>;
}

export interface FetchPublicTextOptions {
  readonly resolve?: (hostname: string) => Promise<readonly ResolvedAddress[]>;
  readonly transport?: (request: HopRequest) => Promise<HopResponse>;
  readonly maxRedirects?: number;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
}

export interface PublicText {
  readonly finalUrl: string;
  /** Lower-case media type without parameters. */
  readonly contentType: string;
  readonly text: string;
}

const MAX_REDIRECTS = 5;
const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 15_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TEXT_TYPES = new Set(['text/html', 'text/plain']);
const BLOCKED_MESSAGE = 'That address points to a private or unsupported location, so it cannot be read.';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** Expands an IPv6 literal to its eight 16-bit groups, or null when it is malformed. */
function ipv6Groups(address: string): number[] | null {
  let text = address;
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const parts = tail.split('.').map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
      return null;
    }
    text = `${text.slice(0, lastColon + 1)}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] === '' ? [] : halves[0].split(':');
  const rest = halves.length === 2 ? (halves[1] === '' ? [] : halves[1].split(':')) : [];
  const fill = 8 - head.length - rest.length;
  if ((halves.length === 1 && fill !== 0) || fill < 0) {
    return null;
  }
  const groups = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...rest].map((part) =>
    Number.parseInt(part, 16),
  );
  return groups.length === 8 && groups.every((group) => Number.isInteger(group) && group >= 0 && group <= 0xffff)
    ? groups
    : null;
}

function embeddedIpv4(groups: readonly number[], high: number, low: number): string {
  return `${groups[high] >> 8}.${groups[high] & 255}.${groups[low] >> 8}.${groups[low] & 255}`;
}

/** True when the address is not a public unicast address. Unparseable input counts as blocked. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return blocked.check(address, 'ipv4');
  }
  if (family !== 6) {
    return true;
  }
  const groups = ipv6Groups(address);
  if (!groups) {
    return true;
  }
  const leadingZeros = groups.slice(0, 5).every((group) => group === 0);
  if (leadingZeros && groups[5] === 0xffff) {
    return blocked.check(embeddedIpv4(groups, 6, 7), 'ipv4');
  }
  // 64:ff9b::/96 (NAT64) carries an IPv4 address in the last 32 bits.
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return blocked.check(embeddedIpv4(groups, 6, 7), 'ipv4');
  }
  // 2002::/16 (6to4) carries one in bits 16 to 48.
  if (groups[0] === 0x2002) {
    return blocked.check(embeddedIpv4(groups, 1, 2), 'ipv4');
  }
  // ::/96 (IPv4-compatible) is deprecated and only ever used to smuggle an IPv4 address.
  if (groups.slice(0, 6).every((group) => group === 0)) {
    return true;
  }
  return blocked.check(address, 'ipv6');
}

function parseTarget(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TermsFetchError('blocked', 'That is not a valid web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TermsFetchError('blocked', 'Only http and https addresses can be read.');
  }
  if (url.username !== '' || url.password !== '') {
    throw new TermsFetchError('blocked', 'Addresses with a username or password cannot be read.');
  }
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    throw new TermsFetchError('blocked', 'Only the standard web ports can be read.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new TermsFetchError('blocked', BLOCKED_MESSAGE);
  }
  return url;
}

async function resolvePublicAddress(
  url: URL,
  resolve: (hostname: string) => Promise<readonly ResolvedAddress[]>,
): Promise<{ address: string; family: 4 | 6 }> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  let addresses: readonly ResolvedAddress[];
  if (literal !== 0) {
    addresses = [{ address: host, family: literal }];
  } else {
    try {
      addresses = await resolve(host);
    } catch {
      throw new TermsFetchError('failed', 'That address could not be found.');
    }
  }
  if (addresses.length === 0) {
    throw new TermsFetchError('failed', 'That address could not be found.');
  }
  // One private answer among public ones is enough to refuse: the client could be given any of them.
  if (addresses.some((entry) => isBlockedAddress(entry.address))) {
    throw new TermsFetchError('blocked', BLOCKED_MESSAGE);
  }
  const first = addresses[0];
  return { address: first.address, family: isIP(first.address) === 6 ? 6 : 4 };
}

async function defaultResolve(hostname: string): Promise<readonly ResolvedAddress[]> {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

/**
 * Names the reader in the usual crawler form. Some publishers answer 403 to a user agent that does
 * not start with "Mozilla/5.0 (compatible; …)", which blocked both entry titles and terms.
 */
const USER_AGENT = 'Mozilla/5.0 (compatible; ComperFlow/1.0)';
function defaultTransport(hop: HopRequest): Promise<HopResponse> {
  const send = hop.url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<HopResponse>((resolve, reject) => {
    const req = send(
      {
        host: hop.url.hostname.replace(/^\[|\]$/g, ''),
        port: hop.url.port === '' ? undefined : Number(hop.url.port),
        path: `${hop.url.pathname}${hop.url.search}`,
        method: 'GET',
        headers: { accept: 'text/html,text/plain;q=0.9', 'user-agent': USER_AGENT },
        signal: hop.signal,
        // Pin the connection to the address that passed the check.
        lookup: (_hostname, lookupOptions, callback) => {
          if (lookupOptions.all) {
            callback(null, [{ address: hop.address, family: hop.family }]);
          } else {
            callback(null, hop.address, hop.family);
          }
        },
      },
      (res: IncomingMessage) => {
        const headers: Record<string, string | undefined> = {};
        for (const [name, value] of Object.entries(res.headers)) {
          headers[name] = Array.isArray(value) ? value[0] : value;
        }
        resolve({ status: res.statusCode ?? 0, headers, body: res });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function readBody(body: AsyncIterable<Uint8Array>, maxBytes: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new TermsFetchError('failed', 'That page is too large to read. Paste the text instead.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Checks every hop and follows the redirects itself, then hands the final answer to `handle`.
 * Shared by the terms reader and the entry-link check so the SSRF rules exist in one place.
 */
async function walkPublicUrl<T>(
  url: string,
  options: FetchPublicTextOptions,
  signal: AbortSignal,
  handle: (response: HopResponse, finalUrl: URL) => T | Promise<T>,
): Promise<T> {
  const resolve = options.resolve ?? defaultResolve;
  const transport = options.transport ?? defaultTransport;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  let current = parseTarget(url);
  for (let hops = 0; hops <= maxRedirects; hops += 1) {
    const { address, family } = await resolvePublicAddress(current, resolve);
    let response: HopResponse;
    try {
      response = await transport({ url: current, address, family, signal });
    } catch (error) {
      if (error instanceof TermsFetchError) {
        throw error;
      }
      throw new TermsFetchError('failed', 'That page could not be fetched.');
    }
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers['location'];
      if (!location) {
        throw new TermsFetchError('failed', 'That page redirected without saying where.');
      }
      let next: string;
      try {
        next = new URL(location, current).href;
      } catch {
        throw new TermsFetchError('failed', 'That page redirected to an invalid address.');
      }
      current = parseTarget(next);
      continue;
    }
    return await handle(response, current);
  }
  throw new TermsFetchError('failed', 'That page redirected too many times.');
}

async function fetchChain(url: string, options: FetchPublicTextOptions, signal: AbortSignal): Promise<PublicText> {
  return walkPublicUrl(url, options, signal, async (response, finalUrl) => {
    if (response.status < 200 || response.status >= 300) {
      throw new TermsFetchError('failed', `That page answered with status ${response.status}.`);
    }
    const contentType = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!TEXT_TYPES.has(contentType)) {
      throw new TermsFetchError(
        'unsupported',
        `That address is ${contentType === '' ? 'an unknown file type' : contentType}, which cannot be read. Paste the text of the terms instead.`,
      );
    }
    const text = await readBody(response.body, options.maxBytes ?? MAX_BYTES);
    return { finalUrl: finalUrl.href, contentType, text };
  });
}

export interface PublicUrlProbe {
  readonly finalUrl: string;
  readonly status: number;
}

/** Stops a body that will not be read, so the socket is released instead of drained. */
function discardBody(body: AsyncIterable<Uint8Array>): void {
  (body as { destroy?: () => void }).destroy?.();
}

/**
 * Loads a public URL only as far as its final address and status, under the same SSRF rules as
 * `fetchPublicText`, and throws the body away. Used to check a cleaned entry link still works
 * without paying to download a page the capture already has.
 */
export async function probePublicUrl(
  url: string,
  options: FetchPublicTextOptions = {},
): Promise<PublicUrlProbe> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TermsFetchError('failed', 'That page took too long to answer.'));
    }, options.timeoutMs ?? TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      walkPublicUrl(url, options, controller.signal, (response, finalUrl) => {
        if (response.status < 200 || response.status >= 400) {
          throw new TermsFetchError('failed', `That page answered with status ${response.status}.`);
        }
        discardBody(response.body);
        return { finalUrl: finalUrl.href, status: response.status };
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function fetchPublicText(url: string, options: FetchPublicTextOptions = {}): Promise<PublicText> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TermsFetchError('failed', 'That page took too long to answer.'));
    }, options.timeoutMs ?? TIMEOUT_MS);
  });
  try {
    return await Promise.race([fetchChain(url, options, controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

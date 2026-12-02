/**
 * Reachability check for a cleaned entry link.
 *
 * Stripping analytics and referral parameters almost never changes which page a server returns,
 * but a few sites treat the share or campaign link as the only way in: without it they answer with
 * an error, or redirect to their home page. A listing should keep the address the page gave in
 * that case rather than point people at a dead end, so the capture asks before it swaps the link.
 */
import { probePublicUrl, type PublicUrlProbe } from './safe-fetch';

export type EntryUrlProbe = (url: string) => Promise<PublicUrlProbe>;

/** Longest a check may take; the capture already has the listing and only wants the answer. */
export const ENTRY_URL_CHECK_TIMEOUT_MS = 10_000;

/** True when the address still answers, and did not send an inner page to the site's home page. */
export async function entryUrlLoads(
  url: string,
  probe: EntryUrlProbe = (target) => probePublicUrl(target, { timeoutMs: ENTRY_URL_CHECK_TIMEOUT_MS }),
): Promise<boolean> {
  try {
    const { finalUrl } = await probe(url);
    return !redirectedToHomePage(url, finalUrl);
  } catch {
    return false;
  }
}

/**
 * True when a page address was redirected to the site root. A listing's own page going to `/` is
 * the usual "this competition has ended" bounce, which is exactly what a cleaned link must not do
 * silently. A site root that was asked for, or a redirect to a deeper page, is not this case.
 */
export function redirectedToHomePage(url: string, finalUrl: string): boolean {
  try {
    const requested = new URL(url).pathname.replace(/\/+$/, '');
    const landed = new URL(finalUrl).pathname.replace(/\/+$/, '');
    return requested !== '' && landed === '';
  } catch {
    return false;
  }
}

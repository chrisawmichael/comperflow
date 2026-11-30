/** True for a mailto: entry link, used by competitions that are entered by email. */
export function isMailtoLink(url: string): boolean {
  return /^mailto:/i.test(url.trim());
}

/** Link target for an entry link: web pages open in a new tab, mailto: links open the mail app in place. */
export function entryLinkTarget(url: string): '_blank' | null {
  return isMailtoLink(url) ? null : '_blank';
}

/** True for a mailto: entry link, used by competitions that are entered by email. */
export function isMailtoLink(url: string): boolean {
  return /^mailto:/i.test(url.trim());
}

/** Link target for an entry link: web pages open in a new tab, mailto: links open the mail app in place. */
export function entryLinkTarget(url: string): '_blank' | null {
  return isMailtoLink(url) ? null : '_blank';
}
/**
 * The address and subject of a mailto: link, or null when it is not one. Browser-safe.
 * The address is the text before `?`. The subject is the `subject` field (any case), with `+`
 * read as a space and whitespace collapsed; a subject that is not valid percent-encoding is kept
 * as written. Other fields (body, cc) and any #fragment are ignored. Never throws.
 */
export function parseMailto(url: string): { address: string; subject: string } | null {
  if (!isMailtoLink(url)) {
    return null;
  }
  const rest = url.trim().replace(/^mailto:/i, '').replace(/#.*$/, '');
  const queryAt = rest.indexOf('?');
  const address = (queryAt === -1 ? rest : rest.slice(0, queryAt)).trim();
  let subject = '';
  for (const param of queryAt === -1 ? [] : rest.slice(queryAt + 1).split('&')) {
    const eq = param.indexOf('=');
    if (eq !== -1 && param.slice(0, eq).toLowerCase() === 'subject') {
      const raw = param.slice(eq + 1).replace(/\+/g, ' ');
      try {
        subject = decodeURIComponent(raw);
      } catch {
        subject = raw;
      }
      subject = subject.replace(/\s+/g, ' ').trim();
      break;
    }
  }
  return { address, subject };
}

/**
 * Turns the page into plain text for the model while keeping the cues a person
 * would use to read it, which `innerText` throws away:
 *   **bold**        text in bold (the usual way a quiz answer is marked)
 *   ~~struck~~      struck-through text
 *   [x] / [ ]       ticked and unticked checkboxes and radio buttons
 *   (selected)      the chosen option of a drop-down
 *   [text](url)     link text with its address
 *   [image: alt]    images that have alt text
 *
 * This is a classic content script that loads before content.ts, so the
 * function below is shared through the content script's global scope. It has
 * no imports and touches nothing on the page.
 */
function serializePageText(root: HTMLElement, maxChars: number, skipId: string): string {
  const SKIP = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'HEAD', 'IFRAME', 'CANVAS', 'OBJECT', 'LINK', 'META',
  ]);
  const BLOCK = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
    'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL',
    'OPTION', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TR', 'UL',
  ]);
  const NATURALLY_BOLD = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TH', 'THEAD', 'SUMMARY', 'LEGEND']);
  let emitted = 0;

  function weight(element: Element): number {
    const raw = getComputedStyle(element).fontWeight;
    if (raw === 'bold') {
      return 700;
    }
    if (raw === 'normal') {
      return 400;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : 400;
  }

  function wrap(inner: string, marker: string): string {
    const trimmed = inner.trim();
    if (!trimmed) {
      return inner;
    }
    const start = inner.indexOf(trimmed);
    return inner.slice(0, start) + marker + trimmed + marker + inner.slice(start + trimmed.length);
  }

  function walk(node: Node, inPre: boolean, parentBold: boolean): string {
    if (emitted > maxChars * 2) {
      return '';
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const data = (node as Text).data;
      const text = inPre ? data : data.replace(/\s+/g, ' ');
      emitted += text.length;
      return text;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return '';
    }
    const element = node as HTMLElement;
    // Upper-case: elements in the SVG namespace keep lower-case tag names ("svg", "style") even in an
    // HTML page, so without this an inline icon's <style> CSS leaked into the text sent to the model.
    const tag = element.tagName.toUpperCase();
    if (SKIP.has(tag) || element.id === skipId || element.hidden) {
      return '';
    }
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return '';
    }

    if (tag === 'BR') {
      return '\n';
    }
    if (tag === 'IMG') {
      const alt = (element.getAttribute('alt') ?? '').trim();
      return alt ? `[image: ${alt.slice(0, 80)}]` : '';
    }
    if (tag === 'INPUT') {
      const type = (element as HTMLInputElement).type;
      if (type === 'checkbox' || type === 'radio') {
        return (element as HTMLInputElement).checked ? '[x] ' : '[ ] ';
      }
      return '';
    }

    const bold =
      !NATURALLY_BOLD.has(tag) && (tag === 'B' || tag === 'STRONG' || weight(element) >= 600);
    let inner = '';
    for (const child of Array.from(element.childNodes)) {
      inner += walk(child, inPre || tag === 'PRE', parentBold || bold);
    }

    if (tag === 'OPTION' && (element as HTMLOptionElement).selected) {
      inner = `${inner.trim()} (selected)`;
    }
    if (tag === 'A') {
      const href = (element as HTMLAnchorElement).href;
      const label = inner.trim();
      if (label && /^https?:/i.test(href) && href !== location.href && label !== href) {
        inner = inner.replace(label, `[${label}](${href})`);
      }
    }
    if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
      inner = wrap(inner, '~~');
    }
    // Only mark the outermost bold element, so nested <b><strong> does not double up.
    if (bold && !parentBold) {
      inner = wrap(inner, '**');
    }
    if (tag === 'TD' || tag === 'TH') {
      return `${inner} | `;
    }
    return BLOCK.has(tag) ? `\n${inner}\n` : inner;
  }

  const raw = walk(root, false, false);
  return raw
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').replace(/(\s*\|\s*)+$/, '').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars);
}

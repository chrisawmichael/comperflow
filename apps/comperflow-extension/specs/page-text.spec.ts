/**
 * page-text.ts is a classic content script with no exports, so the spec transpiles it and runs it
 * inside a jsdom window, the way Chrome loads it before content.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const SOURCE = readFileSync(new URL('../src/page-text.ts', import.meta.url), 'utf8');
const SCRIPT = ts.transpileModule(SOURCE, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

type Serialize = (root: HTMLElement, maxChars: number, skipId: string) => string;

function pageText(body: string): string {
  // Chrome's default stylesheet hides only HTML <style> elements; jsdom's hides every <style>.
  // This rule makes jsdom behave like Chrome for <style> inside an inline SVG.
  const dom = new JSDOM(`<head><style>svg style { display: inline }</style></head><body>${body}</body>`, {
    runScripts: 'outside-only',
    url: 'https://page.example/competition',
  });
  dom.window.eval(`${SCRIPT}\nwindow.__serializePageText = serializePageText;`);
  const serialize = (dom.window as unknown as { __serializePageText: Serialize }).__serializePageText;
  return serialize(dom.window.document.body, 60_000, 'cf-panel');
}

describe('serializePageText', () => {
  it('leaves out the CSS of an inline SVG icon inside a link', () => {
    // Shape of the Cruise & Travel share buttons, whose icon CSS made the model add the "tech" label.
    const text = pageText(
      '<p>Win a cruise. <a href="https://x.example/share"><svg viewBox="0 0 10 10"><style>.st0 { fill: #fff; stroke-width: 0.5 !important; }</style><path d="M0 0"/></svg> Share</a></p>',
    );
    assert.equal(text, 'Win a cruise. [Share](https://x.example/share)');
  });
  it('leaves out page-level script and style', () => {
    const text = pageText('<p>Prize</p><style>p { color: red }</style><script>var x = 1;</script>');
    assert.equal(text, 'Prize');
  });
  it('keeps the cues the model reads: bold, links, ticked boxes and image alt text', () => {
    const text = pageText(
      '<p>Answer: <b>Blue</b></p><p><a href="https://example.com/terms">Terms</a></p><p><input type="checkbox" checked> I agree</p><img alt="Prize photo" src="x.png">',
    );
    assert.match(text, /\*\*Blue\*\*/);
    assert.match(text, /\[Terms\]\(https:\/\/example\.com\/terms\)/);
    assert.match(text, /\[x\] I agree/);
    assert.match(text, /\[image: Prize photo\]/);
  });
});

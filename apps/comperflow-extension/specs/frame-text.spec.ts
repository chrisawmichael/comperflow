/**
 * frame-text.ts is a classic content script with no exports, so the spec transpiles it and runs it
 * inside a jsdom window, the way Chrome loads it before content.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const SOURCE = readFileSync(new URL('../src/frame-text.ts', import.meta.url), 'utf8');
const SCRIPT = ts.transpileModule(SOURCE, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;

interface Frame {
  readonly url: string;
  readonly text: string;
  readonly textTruncated: boolean;
  readonly iframes: number;
}

interface Merged {
  readonly text: string;
  readonly framesRead: number;
  readonly framesCut: number;
}

type Append = (parent: string, frames: readonly Frame[], maxChars: number) => Merged;

const dom = new JSDOM('', { runScripts: 'outside-only' });
dom.window.eval(`${SCRIPT}\nwindow.__appendFrameTexts = appendFrameTexts;`);
const appendFrameTexts = (dom.window as unknown as { __appendFrameTexts: Append }).__appendFrameTexts;

function frame(url: string, text: string, extra: Partial<Frame> = {}): Frame {
  return { url, text, textTruncated: false, iframes: 0, ...extra };
}

const QUESTION = 'In which country is the show F Ward set? Options: Austria / Argentina / Australia';

describe('appendFrameTexts', () => {
  it('appends a frame under a marker naming it', () => {
    const merged = appendFrameTexts('Win £1,000 with Channel 4!', [frame('https://eu-x.wayin.com/e/1', QUESTION)], 1000);
    assert.equal(merged.framesRead, 1);
    assert.equal(merged.framesCut, 0);
    assert.match(merged.text, /^Win £1,000 with Channel 4!\n\n\[embedded frame: https:\/\/eu-x\.wayin\.com\/e\/1\]\nIn which country/);
  });
  it('leaves out a frame with almost no text, such as an ad or consent shell', () => {
    const merged = appendFrameTexts('Main page', [frame('https://ads.example/px', 'Cookie notice')], 1000);
    assert.equal(merged.text, 'Main page');
    assert.equal(merged.framesRead, 0);
    assert.equal(merged.framesCut, 0);
  });
  it('keeps the frames in the order the worker collected them', () => {
    const merged = appendFrameTexts('Main', [
      frame('https://a.example/one', 'A'.repeat(60)),
      frame('https://b.example/two', 'B'.repeat(60)),
    ], 1000);
    assert.ok(merged.text.indexOf('a.example/one') < merged.text.indexOf('b.example/two'));
    assert.equal(merged.framesRead, 2);
  });
  it('keeps only the part of a frame that fits', () => {
    const merged = appendFrameTexts('x'.repeat(60), [frame('https://x.example/embed', 'y'.repeat(500))], 200);
    assert.equal(merged.text.length, 200);
    assert.equal(merged.framesRead, 0);
    assert.equal(merged.framesCut, 1);
    assert.match(merged.text, /\[embedded frame: https:\/\/x\.example\/embed\]\ny+$/);
  });
  it('leaves out a frame the payload has no room for', () => {
    const merged = appendFrameTexts('x'.repeat(60), [frame('https://x.example/embed', 'y'.repeat(500))], 100);
    assert.equal(merged.text, 'x'.repeat(60));
    assert.equal(merged.framesRead, 0);
    assert.equal(merged.framesCut, 1);
  });
  it('says a frame was cut when the frame itself was already truncated', () => {
    const merged = appendFrameTexts('Main', [frame('https://x.example/embed', 'y'.repeat(60), { textTruncated: true })], 1000);
    assert.equal(merged.framesCut, 1);
    assert.equal(merged.framesRead, 0);
  });
  it('leaves the page text alone when the payload is already full', () => {
    const merged = appendFrameTexts('x'.repeat(100), [frame('https://x.example/embed', 'y'.repeat(100))], 100);
    assert.equal(merged.text, 'x'.repeat(100));
    assert.equal(merged.framesCut, 1);
  });
});

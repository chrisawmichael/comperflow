/**
 * Frame text: what the top document contributes to a capture, plus the text of every frame on the
 * page.
 *
 * A competition page can keep its whole body — the prize, the question, the options and the entry
 * form — inside a cross-origin embed (a Wayin campaign, a Gleam widget, a hosted entry form). The
 * top document cannot read a cross-origin frame, so each frame runs its own copy of content.ts and
 * reports its own text through the service worker (see content.ts and background.ts). This file
 * holds the rules for what of that is worth sending and how the payload stays inside the capture
 * limit.
 *
 * Like page-text.ts this is a classic content script that loads before content.ts, so it has no
 * imports and touches nothing on the page.
 */

/** One frame's report, as the service worker collected it. */
interface CapturedFrame {
  readonly url: string;
  readonly text: string;
  readonly textTruncated: boolean;
  /** Direct <iframe> children of that frame's own document. */
  readonly iframes: number;
}

/** A frame with less text than this is an ad, tracker or widget shell: nothing worth sending. */
const MIN_FRAME_TEXT_CHARS = 40;

/** Longest frame address kept in the marker; a data: URL is worth nothing here. */
const MAX_FRAME_URL_CHARS = 300;

interface MergedPageText {
  readonly text: string;
  /** Frames whose whole text fitted in the payload. */
  readonly framesRead: number;
  /** Frames read only in part, or not at all, because the payload was full. */
  readonly framesCut: number;
}

/**
 * Appends each frame's text under a marker naming the frame, in the order the worker collected
 * them, never past `maxChars`. Frames with almost no text are left out: they are ads, trackers and
 * consent shells, and their copy only makes the model's job harder.
 */
function appendFrameTexts(
  parent: string,
  frames: readonly CapturedFrame[],
  maxChars: number,
): MergedPageText {
  let text = parent.slice(0, maxChars);
  let framesRead = 0;
  let framesCut = 0;
  for (const frame of frames) {
    const body = frame.text.trim();
    if (body.length < MIN_FRAME_TEXT_CHARS) {
      continue;
    }
    const url = frame.url.replace(/[<>\s]+/g, '').slice(0, MAX_FRAME_URL_CHARS);
    const marker = `\n\n[embedded frame: ${url}]\n`;
    const room = maxChars - text.length;
    if (room <= marker.length) {
      framesCut += 1;
      continue;
    }
    const taken = body.slice(0, room - marker.length);
    text += marker + taken;
    if (taken.length < body.length || frame.textTruncated) {
      framesCut += 1;
    } else {
      framesRead += 1;
    }
  }
  return { text, framesRead, framesCut };
}

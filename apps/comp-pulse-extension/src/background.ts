import { API_BASE } from './config.js';

interface ExtensionMessage {
  readonly type?: unknown;
  readonly payload?: unknown;
  readonly jobId?: unknown;
  readonly requestId?: unknown;
}

interface ApiError {
  readonly error?: { readonly code?: string; readonly message?: string };
}

/**
 * All network calls live in the service worker. A content script inherits the
 * page's origin, so a direct fetch to the local API would be rejected by CORS;
 * the worker has host permission for it and is not subject to that check.
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // A frame answering a collect: nothing to reply to, the worker settles the panel's request.
  if ((message as { readonly type?: unknown } | null)?.type === 'cp.frame.text') {
    recordFrameReport(message, sender);
    return false;
  }
  void handle(message as ExtensionMessage, sender).then(sendResponse);
  // Keep the message channel open for the async reply.
  return true;
});

async function handle(message: ExtensionMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  try {
    if (message.type === 'cp.frames.collect') {
      return await collectRequestedFrames(message, sender);
    }
    if (message.type === 'cp.capture') {
      return await capture(message.payload);
    }
    if (message.type === 'cp.enter') {
      return await start('/api/extension/enter', message.payload);
    }
    if (message.type === 'cp.job') {
      if (typeof message.jobId !== 'string' || message.jobId === '') {
        return { ok: false, error: 'A job id is required' };
      }
      return await poll(`/api/extension/jobs/${encodeURIComponent(message.jobId)}`);
    }
    return { ok: false, error: `Unknown message type: ${String(message.type)}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Longest a capture request may run before the worker stops waiting for its answer.
 * Captures are queued by the API (one at a time by default), so a burst of 10+ tabs can wait
 * many minutes for its turn; this matches the API's own 15-minute request timeout.
 */
const CAPTURE_TIMEOUT_MS = 900_000;

/** Captures this worker is waiting on: queued at the API or still being analysed. */
let pendingCaptures = 0;

/**
 * Shows how many captures are in flight on the toolbar icon, and nothing when none are.
 * The count lives in the worker so it survives the popup closing, which is when it is needed.
 */
function updateBadge(): void {
  try {
    void chrome.action
      .setBadgeText({ text: pendingCaptures > 0 ? String(pendingCaptures) : '' })
      .catch(() => undefined);
  } catch {
    // A reloaded extension leaves this worker orphaned; a badge is not worth failing a capture over.
  }
}

/**
 * Sends one capture and waits for that capture's own result. The request is made here, in the
 * service worker, so closing the popup never aborts a capture that is still in the queue.
 */
async function capture(payload: unknown): Promise<unknown> {
  pendingCaptures += 1;
  updateBadge();
  try {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/api/extension/capture`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload ?? {}),
        // Never cut off a capture that is still waiting behind others in the queue.
        signal: AbortSignal.timeout(CAPTURE_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        return {
          ok: false,
          error:
            'Comp-Pulse did not answer within 15 minutes. The capture may still have been saved; check the backoffice.',
        };
      }
      return unreachable();
    }
    const body = await readBody(response);
    if (!response.ok) {
      return failure(response, body);
    }
    // The route replies with the finished capture itself (page type, saved listings, errors).
    return { ok: true, result: body };
  } finally {
    pendingCaptures -= 1;
    updateBadge();
  }
}

/** Starts a job. The entry route answers 202 with `{ jobId }`. */
async function start(path: string, payload: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    });
  } catch {
    return unreachable();
  }
  const body = await readBody(response);
  if (!response.ok) {
    return failure(response, body);
  }
  const jobId = (body as { jobId?: unknown } | null)?.jobId;
  if (typeof jobId !== 'string' || jobId === '') {
    return { ok: false, error: 'Comp-Pulse accepted the request but returned no job id.' };
  }
  return { ok: true, jobId };
}

/** Reads a job snapshot. */
async function poll(path: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`);
  } catch {
    return unreachable();
  }
  const body = await readBody(response);
  if (!response.ok) {
    return failure(response, body);
  }
  return { ok: true, job: body };
}

interface FrameReport {
  readonly url: string;
  readonly text: string;
  readonly textTruncated: boolean;
  /** Direct iframes of that frame's own document. */
  readonly iframes: number;
  /** True for the top document, whose text the panel already has. */
  readonly top: boolean;
}

interface PendingCollect {
  readonly tabId: number;
  readonly reports: FrameReport[];
  readonly timer: ReturnType<typeof setTimeout>;
  readonly finish: () => void;
}

/**
 * A capture asks for every frame's text. A content script cannot message another frame, and a
 * broadcast message surfaces only one reply, so frames each send their text back to the worker
 * and the worker waits a moment for them before answering the panel.
 */
const pendingCollects = new Map<string, PendingCollect>();

/** Frames answer in milliseconds; one that misses this window is reported as not read. */
const FRAME_REPORT_MS = 700;

/** Longest text accepted from one frame: a frame cannot enlarge the payload on its own. */
const MAX_FRAME_TEXT_CHARS = 60_000;

async function collectRequestedFrames(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  if (typeof message.requestId !== 'string' || message.requestId === '') {
    return { ok: false, error: 'A request id is required' };
  }
  const tabId = sender.tab?.id;
  if (tabId === undefined) {
    return { ok: true, frames: [] };
  }
  return { ok: true, frames: await collectFrames(tabId, message.requestId) };
}

function collectFrames(tabId: number, requestId: string): Promise<readonly FrameReport[]> {
  return new Promise((resolve) => {
    const finish = (): void => {
      const pending = pendingCollects.get(requestId);
      if (!pending) {
        return;
      }
      pendingCollects.delete(requestId);
      clearTimeout(pending.timer);
      resolve(pending.reports);
    };
    const timer = setTimeout(finish, FRAME_REPORT_MS);
    pendingCollects.set(requestId, { tabId, reports: [], timer, finish });
    // Rejects when no frame has a content script (a restricted page). Nothing to wait for then.
    void chrome.tabs.sendMessage(tabId, { type: 'cp.frames.collect', requestId }).catch(finish);
  });
}

/** Clamped iframe count: a page cannot inflate how many frames the capture thinks it missed. */
function frameCount(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 0), 200) : 0;
}

/** Keeps one frame's answer, when it belongs to a collect this tab is waiting for. */
function recordFrameReport(message: unknown, sender: chrome.runtime.MessageSender): void {
  const item = (typeof message === 'object' && message !== null ? message : {}) as Record<string, unknown>;
  const requestId = typeof item['requestId'] === 'string' ? item['requestId'] : '';
  const pending = pendingCollects.get(requestId);
  const tabId = sender.tab?.id;
  if (!pending || tabId === undefined || pending.tabId !== tabId) {
    return;
  }
  pending.reports.push({
    url: typeof item['url'] === 'string' ? item['url'] : '',
    text: typeof item['text'] === 'string' ? item['text'].slice(0, MAX_FRAME_TEXT_CHARS) : '',
    textTruncated: item['textTruncated'] === true,
    iframes: frameCount(item['iframes']),
    top: sender.frameId === 0,
  });
}

function unreachable(): { ok: false; error: string } {
  return {
    ok: false,
    error: `Could not reach Comp-Pulse at ${API_BASE}. Is capture-api running (npm run api:capture, or npm run dev)? After a rebuild, reload the extension in chrome://extensions.`,
  };
}

async function readBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function failure(response: Response, body: unknown): { ok: false; error: string } {
  const message = (body as ApiError | null)?.error?.message;
  return {
    ok: false,
    error: message
      ? `Comp-Pulse rejected the request (${response.status}): ${message}`
      : `Comp-Pulse API returned ${response.status}.`,
  };
}

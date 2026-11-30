import { API_BASE } from './config.js';

interface ExtensionMessage {
  readonly type?: unknown;
  readonly payload?: unknown;
  readonly jobId?: unknown;
}

interface ApiError {
  readonly error?: { readonly code?: string; readonly message?: string };
}

/**
 * All network calls live in the service worker. A content script inherits the
 * page's origin, so a direct fetch to the local API would be rejected by CORS;
 * the worker has host permission for it and is not subject to that check.
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  void handle(message as ExtensionMessage).then(sendResponse);
  // Keep the message channel open for the async reply.
  return true;
});

async function handle(message: ExtensionMessage): Promise<unknown> {
  try {
    if (message.type === 'cp.capture') {
      return await start('/api/extension/capture', message.payload);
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

/** Starts a job. The API answers 202 with `{ jobId }`. */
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

function unreachable(): { ok: false; error: string } {
  return {
    ok: false,
    error: `Could not reach Comp-Pulse at ${API_BASE}. Is capture-api running (npm run capture-api, or npm run dev)?`,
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

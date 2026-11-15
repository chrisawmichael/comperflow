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
      return await post('/api/extension/capture', message.payload);
    }
    if (message.type === 'cp.enter') {
      return await post('/api/extension/enter', message.payload);
    }
    if (message.type === 'cp.job') {
      if (typeof message.jobId !== 'string' || message.jobId === '') {
        return { ok: false, error: 'A job id is required' };
      }
      return await get(`/api/extension/jobs/${encodeURIComponent(message.jobId)}`);
    }
    return { ok: false, error: `Unknown message type: ${String(message.type)}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function post(path: string, payload: unknown): Promise<unknown> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
  return read(response);
}

async function get(path: string): Promise<unknown> {
  const response = await fetch(`${API_BASE}${path}`);
  return read(response);
}

async function read(response: Response): Promise<unknown> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message = (body as ApiError | null)?.error?.message;
    return {
      ok: false,
      error: message ?? `Comp-Pulse API returned ${response.status}. Is it running on ${API_BASE}?`,
    };
  }

  if (body && typeof body === 'object' && 'id' in body) {
    return { ok: true, jobId: (body as { id: string }).id };
  }
  return { ok: true, job: body };
}

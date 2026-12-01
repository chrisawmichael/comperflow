/**
 * The in-page panel. This file is loaded as a classic content script, so it has
 * no imports and lives entirely inside one IIFE with a shadow root, which keeps
 * page styles from leaking in either direction.
 */
interface JobSnapshot {
  readonly id: string;
  readonly kind: string;
  readonly status: 'queued' | 'running' | 'succeeded' | 'failed';
  readonly result: unknown;
  readonly error: string | null;
}

interface Reply {
  readonly ok: boolean;
  readonly jobId?: string;
  readonly job?: JobSnapshot;
  /** A finished capture's own result: the capture route answers directly instead of a job id. */
  readonly result?: unknown;
  readonly error?: string;
}

interface CaptureResultView {
  readonly pageType: string;
  readonly reason: string;
  readonly forum: { readonly name: string } | null;
  readonly captured: readonly {
    readonly title: string;
    readonly decision: string;
    readonly tier: number | null;
    readonly filled?: readonly string[];
    readonly termsRead?: boolean;
  }[];
  readonly skipped?: number;
  readonly errors: readonly string[];
  readonly warnings?: readonly string[];
}

interface EntryResultView {
  readonly status: string;
  readonly message: string;
  readonly steps: readonly {
    readonly step: number;
    readonly action: string;
    readonly target: string | null;
    readonly value: string | null;
  }[];
}

type Tone = 'idle' | 'busy' | 'ok' | 'error';

const ROOT_ID = 'comp-pulse-panel-root';

/** Longest text the page (or one frame of it) may contribute before frames are merged. */
const MAX_TEXT = 60_000;

/**
 * Every frame answers this, the top one included: its text is what a capture always sent, and its
 * iframe count is how the top frame learns that a frame never answered. A content script cannot
 * message another frame, and a broadcast surfaces only one reply, so each frame sends its text
 * back to the service worker on its own (background.ts collects them).
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const request = message as { readonly type?: unknown; readonly requestId?: unknown } | null;
  if (request?.type !== 'cp.frames.collect' || typeof request.requestId !== 'string') {
    return;
  }
  let text = '';
  let textTruncated = false;
  try {
    const serialized = document.body ? serializePageText(document.body, MAX_TEXT + 1, ROOT_ID) : '';
    textTruncated = serialized.length > MAX_TEXT;
    text = serialized.slice(0, MAX_TEXT);
  } catch {
    text = '';
  }
  void chrome.runtime.sendMessage({
    type: 'cp.frame.text',
    requestId: request.requestId,
    url: location.href,
    text,
    textTruncated,
    iframes: document.querySelectorAll('iframe').length,
  });
  // Acknowledge at once, so the broadcast does not settle before the text arrives.
  sendResponse({ ok: true });
});

(() => {
  // Only the top document gets a panel, and only one per document.
  if (window.top !== window) {
    return;
  }

  if (document.getElementById(ROOT_ID)) {
    return;
  }

  const POLL_MS = 1_500;
  const TIMEOUT_MS = 10 * 60 * 1_000;

  const host = document.createElement('div');
  host.id = ROOT_ID;
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .panel {
        position: fixed; right: 20px; bottom: 20px; z-index: 2147483647;
        width: 280px; overflow: hidden;
        font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        color: #e9eef5; background: #0f151d; border: 1px solid #26313f;
        border-radius: 12px; box-shadow: 0 14px 34px rgba(0, 0, 0, .42);
      }
      .bar {
        display: flex; align-items: center; gap: 8px; padding: 10px 12px;
        background: #141c26; border-bottom: 1px solid #26313f;
      }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #39d98a; flex: none; }
      .name { flex: 1; font-weight: 600; letter-spacing: .2px; }
      .toggle {
        padding: 2px 6px; border: 0; border-radius: 6px; background: none;
        color: #8fa3ba; font: inherit; line-height: 1; cursor: pointer;
      }
      .toggle:hover { background: #1d2734; color: #e9eef5; }
      .body { display: grid; gap: 8px; padding: 10px 12px 12px; }
      .body[hidden] { display: none; }
      button.action {
        width: 100%; padding: 9px 10px; border-radius: 8px; cursor: pointer;
        border: 1px solid #2d3d50; background: #1a2534; color: #e9eef5;
        font: inherit; font-weight: 600; text-align: center;
      }
      button.action:hover:not(:disabled) { background: #213044; }
      button.action.primary { background: #1f6feb; border-color: #2b7ff5; }
      button.action.primary:hover:not(:disabled) { background: #2a7bfa; }
      button.action:disabled { opacity: .55; cursor: progress; }
      button.quiet {
        justify-self: start; padding: 2px 0; border: 0; background: none;
        color: #8fa3ba; font: inherit; font-size: 12px; text-decoration: underline; cursor: pointer;
      }
      button.quiet:hover { color: #e9eef5; }
      .status { margin: 0; min-height: 18px; color: #9fb2c8; }
      .status.busy { color: #e3b341; }
      .status.ok { color: #39d98a; }
      .status.error { color: #ff7b72; }
      .log {
        display: grid; gap: 4px; max-height: 180px; margin: 0; padding: 0;
        overflow: auto; list-style: none; font-size: 12px; color: #b6c6d8;
      }
      .log li { padding-left: 7px; border-left: 2px solid #2d3d50; }
      .log:empty { display: none; }
    </style>
    <div class="panel">
      <div class="bar">
        <span class="dot"></span>
        <span class="name">Comp-Pulse</span>
        <button class="toggle" data-toggle title="Collapse">&minus;</button>
      </div>
      <div class="body" data-body>
        <button class="action primary" data-capture>Capture page</button>
        <button class="action" data-enter>Enter competition</button>
        <button class="quiet" data-copy title="Copy the exact request body that Capture page sends">Copy payload</button>
        <p class="status" data-status>Ready.</p>
        <ul class="log" data-log></ul>
      </div>
    </div>
  `;

  function pick<T extends Element>(selector: string): T {
    const element = shadow.querySelector<T>(selector);
    if (!element) {
      throw new Error(`Panel element missing: ${selector}`);
    }
    return element;
  }

  const body = pick<HTMLDivElement>('[data-body]');
  const status = pick<HTMLParagraphElement>('[data-status]');
  const log = pick<HTMLUListElement>('[data-log]');
  const captureButton = pick<HTMLButtonElement>('[data-capture]');
  const enterButton = pick<HTMLButtonElement>('[data-enter]');
  const copyButton = pick<HTMLButtonElement>('[data-copy]');
  const toggle = pick<HTMLButtonElement>('[data-toggle]');

  let busy = false;

  function setTone(tone: Tone): void {
    status.className = tone === 'idle' ? 'status' : `status ${tone}`;
  }

  function setStatus(text: string, tone: Tone = 'idle'): void {
    status.textContent = text;
    setTone(tone);
  }

  function clearLog(): void {
    log.textContent = '';
  }

  function addLog(text: string): void {
    const item = document.createElement('li');
    item.textContent = text;
    log.append(item);
  }

  function setBusy(next: boolean): void {
    busy = next;
    captureButton.disabled = next;
    enterButton.disabled = next;
  }

  /**
   * Reloading or updating the extension orphans the content scripts already running in open tabs:
   * `chrome.runtime` becomes undefined and every call throws. Only a page refresh brings it back.
   */
  const RELOADED_MESSAGE = 'Comp-Pulse was reloaded. Refresh this page to use it again.';
  function contextAlive(): boolean {
    try {
      return typeof chrome !== 'undefined' && !!chrome.runtime?.id;
    } catch {
      return false;
    }
  }
  async function send(message: Record<string, unknown>): Promise<Reply> {
    if (!contextAlive()) {
      return { ok: false, error: RELOADED_MESSAGE };
    }
    try {
      return (await chrome.runtime.sendMessage(message)) as Reply;
    } catch (error: unknown) {
      const text = error instanceof Error ? error.message : String(error);
      return { ok: false, error: /context invalidated/i.test(text) ? RELOADED_MESSAGE : text };
    }
  }

  /** Direct iframes of one answered frame, clamped: a page cannot inflate the count. */
  function frameCount(raw: unknown): number {
    return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 0), 200) : 0;
  }

  /**
   * Every other frame's text, collected by the service worker. A frame that never answered is not
   * in the list, so the missing count comes from the iframes the answered frames report: their own
   * direct iframes minus the frames that answered.
   */
  async function framesFromOtherFrames(): Promise<{ frames: CapturedFrame[]; unread: number; topReported: boolean }> {
    const requestId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    let reply: unknown;
    try {
      reply = await chrome.runtime.sendMessage({ type: 'cp.frames.collect', requestId });
    } catch {
      return { frames: [], unread: 0, topReported: false };
    }
    const record = (typeof reply === 'object' && reply !== null ? reply : {}) as Record<string, unknown>;
    if (record['ok'] !== true || !Array.isArray(record['frames'])) {
      return { frames: [], unread: 0, topReported: false };
    }
    const frames: CapturedFrame[] = [];
    let iframes = 0;
    let topReported = false;
    for (const raw of record['frames']) {
      if (typeof raw !== 'object' || raw === null) {
        continue;
      }
      const item = raw as Record<string, unknown>;
      const count = frameCount(item['iframes']);
      iframes += count;
      // The top frame is this document: its text is already the payload's own.
      if (item['top'] === true) {
        topReported = true;
        continue;
      }
      frames.push({
        url: typeof item['url'] === 'string' ? item['url'] : '',
        text: typeof item['text'] === 'string' ? item['text'] : '',
        textTruncated: item['textTruncated'] === true,
        iframes: count,
      });
    }
    return { frames, unread: Math.max(0, iframes - frames.length), topReported };
  }

  /**
   * What Capture page sends: the top document's text, then the text of every frame that reported.
   * A competition can keep its prize, question, options and entry form entirely inside a
   * cross-origin embed, which the top document cannot read.
   */
  async function pagePayload(): Promise<Record<string, unknown>> {
    let parent = '';
    try {
      // Text with the cues innerText drops: bold, ticked boxes, link addresses.
      // One character over the limit, so a page that does not fit can be told apart from one that just does.
      parent = document.body ? serializePageText(document.body, MAX_TEXT + 1, ROOT_ID) : '';
    } catch {
      parent = '';
    }
    if (!parent.trim()) {
      parent = document.body ? document.body.innerText : '';
    }
    const parentTruncated = parent.length > MAX_TEXT;
    // Counted here, not from the reports: the panel knows its own document.
    const iframesOnPage = document.querySelectorAll('iframe').length;
    const { frames, unread, topReported } = await framesFromOtherFrames();
    const merged = appendFrameTexts(parent.slice(0, MAX_TEXT), frames, MAX_TEXT);
    // The raw HTML is no longer sent: the server never read it, and it is a
    // poor input for the model compared with the annotated text above.
    return {
      url: location.href,
      title: document.title || location.hostname,
      text: merged.text,
      // A frame read only in part is the same loss as page text cut at the limit.
      textTruncated: parentTruncated || merged.framesCut > 0,
      // Frames that never answered: sandboxed, blank, still loading, or the collect itself failed.
      framesUnread: topReported ? unread : Math.max(unread, iframesOnPage),
      // For diagnosis: 0 means this page had no frame to read when the payload was built.
      framesOnPage: iframesOnPage,
    };
  }

  function fieldName(field: string): string {
    return field.replace(/([A-Z])/g, ' $1').toLowerCase();
  }

  function label(pageType: string): string {
    if (pageType === 'competition') {
      return 'Competition page';
    }
    return pageType === 'forum' ? 'Forum thread' : 'Not a competition page';
  }

  function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function renderCapture(result: CaptureResultView): void {
    const saved = result.captured.length;
    const created = result.captured.filter((item) => item.decision === 'inserted').length;
    const merged = result.captured.filter((item) => item.decision === 'merged').length;
    const queued = result.captured.filter((item) => item.decision === 'queued').length;
    const known = saved - created - merged - queued;
    const skipped = result.skipped ?? 0;
    const failed = result.errors.length;
    const warnings = result.warnings ?? [];
    const parsed = saved + skipped + failed;

    if (result.pageType === 'other') {
      setStatus('No competition found on this page.', 'idle');
    } else if (parsed === 0) {
      setStatus(`${label(result.pageType)}, but no competitions could be read from it.`, 'error');
    } else if (saved === 0) {
      setStatus(`Found ${parsed} but none were saved.`, 'error');
    } else if (failed > 0 || skipped > 0) {
      setStatus(`Saved ${saved} of ${parsed} found.`, 'busy');
    } else if (queued > 0 && created === 0 && merged === 0) {
      setStatus(`Queued ${queued} listing${queued === 1 ? '' : 's'}; the ingest service is unreachable, so they will be retried.`, 'busy');
    } else if (created === 0) {
      const added = result.captured.filter((item) => (item.filled ?? []).length > 0).length;
      setStatus(
        added > 0
          ? `Already in Comp-Pulse. Filled in missing details on ${added}.`
          : 'Already in Comp-Pulse. Nothing new to add.',
        'ok',
      );
    } else {
      setStatus(`Saved ${created} new listing${created === 1 ? '' : 's'} for review.`, 'ok');
    }

    // Part of the page was left out: never let the status read as a clean success.
    if (warnings.length > 0 && status.classList.contains('ok')) {
      setStatus(`${status.textContent ?? ''} Part of the page was not captured.`, 'busy');
    }
    for (const warning of warnings) {
      addLog(`! ${warning}`);
    }
    addLog(`Page type: ${label(result.pageType)}`);
    if (result.reason) {
      addLog(result.reason);
    }
    if (parsed > 0) {
      addLog(`Parsed ${parsed} listing${parsed === 1 ? '' : 's'}`);
    }
    if (saved > 0) {
      const parts = [
        created > 0 ? `${created} new` : '',
        merged > 0 ? `${merged} merged into existing` : '',
        queued > 0 ? `${queued} queued, will retry` : '',
        known > 0 ? `${known} already known` : '',
      ].filter((part) => part !== '');
      addLog(`Saved: ${parts.join(', ')}`);
    }
    if (skipped > 0) {
      addLog(`Skipped ${skipped} with no usable title or link`);
    }

    for (const item of result.captured) {
      const decision =
        item.decision === 'inserted'
          ? 'Created'
          : item.decision === 'merged'
            ? `Merged (tier ${item.tier ?? '?'})`
            : item.decision === 'queued'
              ? 'Queued, will retry'
              : 'Already known';
      addLog(`${decision}: ${item.title}`);
      if (item.filled && item.filled.length > 0) {
        addLog(`Filled in on the existing listing: ${item.filled.map(fieldName).join(', ')}`);
      }
      if (item.termsRead) {
        addLog('Read the terms and conditions');
      }
    }
    if (result.forum) {
      addLog(`Forum: ${result.forum.name}`);
    }
    for (const problem of result.errors) {
      addLog(`! Not saved: ${problem}`);
    }
  }

  function renderEntry(result: EntryResultView): void {
    const tone: Tone =
      result.status === 'ready-to-submit'
        ? 'ok'
        : result.status === 'failed'
          ? 'error'
          : result.status === 'blocked'
            ? 'busy'
            : 'idle';
    setStatus(result.message, tone);
    for (const step of result.steps) {
      const value = step.value ? ` = ${step.value}` : '';
      addLog(`${step.step}. ${step.action} ${step.target ?? ''}${value}`.trim());
    }
  }

  /** Follows an entry job to its end. Captures do not need this: their request carries the result. */
  async function follow(jobId: string): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < TIMEOUT_MS) {
      await delay(POLL_MS);
      const reply = await send({ type: 'cp.job', jobId });
      if (!reply.ok || !reply.job) {
        setStatus('Lost contact with Comp-Pulse while the job was running.', 'error');
        addLog(`! ${reply.error ?? 'The job is no longer available. The API may have restarted.'}`);
        return;
      }

      const job = reply.job;
      if (job.status === 'queued' || job.status === 'running') {
        setStatus(job.status === 'queued' ? 'Queued…' : 'Working…', 'busy');
        continue;
      }
      if (job.status === 'failed') {
        setStatus('Entry failed.', 'error');
        addLog(`! ${job.error ?? 'The job failed with no message.'}`);
        return;
      }

      if (job.result) {
        renderEntry(job.result as EntryResultView);
      } else {
        setStatus('Finished without a result.', 'error');
      }
      return;
    }
    setStatus('Still running. The result will appear in the backoffice.', 'busy');
  }

  async function start(kind: 'capture' | 'enter'): Promise<void> {
    if (busy) {
      return;
    }
    setBusy(true);
    clearLog();
    setStatus(kind === 'capture' ? 'Capturing page…' : 'Opening the competition…', 'busy');

    try {
      const payload = kind === 'capture' ? await pagePayload() : null;
      if (payload) {
        const onPage = Number(payload['framesOnPage'] ?? 0);
        if (onPage > 0) {
          addLog(`Frames: ${onPage} on the page, ${Number(payload['framesUnread'] ?? 0)} unread`);
        }
      }
      const message = payload
        ? { type: 'cp.capture', payload }
        : { type: 'cp.enter', payload: { url: location.href, title: document.title } };

      if (kind === 'capture') {
        // The capture waits in the API's queue, so this reply can take minutes. The request is
        // made by the service worker, so closing the popup does not cancel it.
        setStatus('Sent. Waiting for the model…', 'busy');
      }
      const reply = await send(message);
      if (!reply.ok) {
        setStatus('Request failed.', 'error');
        addLog(`! ${reply.error ?? 'Comp-Pulse returned no answer.'}`);
        return;
      }
      if (kind === 'capture') {
        // The capture route answers with this capture's own result, not a job to follow.
        if (reply.result) {
          renderCapture(reply.result as CaptureResultView);
        } else {
          setStatus('Finished without a result.', 'error');
        }
        return;
      }
      if (!reply.jobId) {
        setStatus('Request failed.', 'error');
        addLog('! Comp-Pulse returned no job id.');
        return;
      }
      setStatus('Started. Opening the competition…', 'busy');
      await follow(reply.jobId);
    } finally {
      setBusy(false);
    }
  }

  /** The async clipboard API needs a secure context; plain-http pages fall back to a hidden textarea. */
  async function writeClipboard(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      body.append(area);
      area.select();
      try {
        return document.execCommand('copy');
      } catch {
        return false;
      } finally {
        area.remove();
      }
    }
  }
  /** Copies exactly what Capture page would send, without calling the API. */
  async function copyPayload(): Promise<void> {
    const payload = await pagePayload();
    const json = JSON.stringify(payload, null, 2);
    const copied = await writeClipboard(json);
    clearLog();
    const onPage = Number(payload['framesOnPage'] ?? 0);
    if (copied) {
      setStatus(
        `Copied payload (${json.length.toLocaleString('en-GB')} characters` +
          (onPage > 0 ? `, ${onPage} frame${onPage === 1 ? '' : 's'} on the page` : '') +
          ').',
        'ok',
      );
    } else {
      setStatus('Could not copy to the clipboard.', 'error');
    }
  }
  captureButton.addEventListener('click', () => {
    void start('capture');
  });
  copyButton.addEventListener('click', () => {
    void copyPayload();
  });

  enterButton.addEventListener('click', () => {
    void start('enter');
  });

  toggle.addEventListener('click', () => {
    body.hidden = !body.hidden;
    toggle.innerHTML = body.hidden ? '+' : '&minus;';
    toggle.title = body.hidden ? 'Expand' : 'Collapse';
  });

  const ENABLED_KEY = 'cpEnabled';
  const DISABLED_SITES_KEY = 'cpDisabledSites';

  const mount = (): boolean => {
    const parent = document.body ?? document.documentElement;
    if (!parent) {
      return false;
    }
    parent.append(host);
    return true;
  };

  function apply(enabled: boolean): void {
    if (!enabled) {
      host.remove();
    } else if (!host.isConnected && !mount()) {
      setTimeout(() => {
        mount();
      }, 500);
    }
  }

  // The toolbar popup writes both keys. Default is enabled everywhere.
  function refresh(): void {
    void chrome.storage.local.get([ENABLED_KEY, DISABLED_SITES_KEY]).then((stored) => {
      const sites = Array.isArray(stored[DISABLED_SITES_KEY]) ? (stored[DISABLED_SITES_KEY] as unknown[]) : [];
      apply(stored[ENABLED_KEY] !== false && !sites.includes(location.hostname));
    });
  }

  refresh();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[ENABLED_KEY] || changes[DISABLED_SITES_KEY])) {
      refresh();
    }
  });
})();

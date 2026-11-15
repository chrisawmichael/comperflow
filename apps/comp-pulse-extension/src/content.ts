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
  }[];
  readonly errors: readonly string[];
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

(() => {
  // Only the top document gets a panel, and only one per document.
  if (window.top !== window) {
    return;
  }

  const ROOT_ID = 'comp-pulse-panel-root';
  if (document.getElementById(ROOT_ID)) {
    return;
  }

  const MAX_TEXT = 60_000;
  const MAX_HTML = 400_000;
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

  function send(message: Record<string, unknown>): Promise<Reply> {
    return chrome.runtime.sendMessage(message).then(
      (reply) => reply as Reply,
      (error: unknown) => ({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  function pagePayload(): Record<string, unknown> {
    const text = (document.body ? document.body.innerText : '').slice(0, MAX_TEXT);
    const html = (document.documentElement ? document.documentElement.outerHTML : '').slice(0, MAX_HTML);
    return {
      url: location.href,
      title: document.title || location.hostname,
      text,
      html,
    };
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
    const count = result.captured.length;
    const summary = count === 0 ? 'no listings captured' : `${count} listing${count === 1 ? '' : 's'}`;
    setStatus(`${label(result.pageType)} — ${summary}`, count > 0 ? 'ok' : 'idle');

    for (const item of result.captured) {
      const decision =
        item.decision === 'inserted'
          ? 'Created'
          : item.decision === 'merged'
            ? `Merged (tier ${item.tier ?? '?'})`
            : 'Already known';
      addLog(`${decision} — ${item.title}`);
    }
    if (result.forum) {
      addLog(`Forum: ${result.forum.name}`);
    }
    for (const problem of result.errors) {
      addLog(`! ${problem}`);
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

  async function follow(jobId: string, kind: 'capture' | 'enter'): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < TIMEOUT_MS) {
      await delay(POLL_MS);
      const reply = await send({ type: 'cp.job', jobId });
      if (!reply.ok || !reply.job) {
        setStatus(reply.error ?? 'Lost contact with Comp-Pulse.', 'error');
        return;
      }

      const job = reply.job;
      if (job.status === 'queued' || job.status === 'running') {
        setStatus(job.status === 'queued' ? 'Queued…' : 'Working…', 'busy');
        continue;
      }
      if (job.status === 'failed') {
        setStatus(job.error ?? 'The job failed.', 'error');
        return;
      }

      const result = job.result;
      if (kind === 'capture' && result) {
        renderCapture(result as CaptureResultView);
      } else if (kind === 'enter' && result) {
        renderEntry(result as EntryResultView);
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
      const message =
        kind === 'capture'
          ? { type: 'cp.capture', payload: pagePayload() }
          : { type: 'cp.enter', payload: { url: location.href, title: document.title } };

      const reply = await send(message);
      if (!reply.ok || !reply.jobId) {
        setStatus(reply.error ?? 'Could not reach Comp-Pulse.', 'error');
        return;
      }
      await follow(reply.jobId, kind);
    } finally {
      setBusy(false);
    }
  }

  captureButton.addEventListener('click', () => {
    void start('capture');
  });

  enterButton.addEventListener('click', () => {
    void start('enter');
  });

  toggle.addEventListener('click', () => {
    body.hidden = !body.hidden;
    toggle.innerHTML = body.hidden ? '+' : '&minus;';
    toggle.title = body.hidden ? 'Expand' : 'Collapse';
  });

  const mount = (): boolean => {
    const parent = document.body ?? document.documentElement;
    if (!parent) {
      return false;
    }
    parent.append(host);
    return true;
  };

  if (!mount()) {
    setTimeout(() => {
      mount();
    }, 500);
  }
})();

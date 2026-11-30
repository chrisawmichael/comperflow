import type { EntryQuestion, EntryResult, EntryStatus, EntryStep } from '@comp-pulse/shared-models';
import { tryCanonicalizeUrl } from '@comp-pulse/ingest-core';
import { isMailtoLink, parseMailto } from '@comp-pulse/shared-models';
import type { JsonSchema, LlmProvider } from './llm-types';

export interface EntryProfile {
  readonly fullName?: string;
  readonly email?: string;
  readonly postcode?: string;
  readonly phone?: string;
  readonly dateOfBirth?: string;
}

export interface EntryTarget {
  readonly url: string;
  readonly title?: string;
  /** Questions with the answers already known, in page order. */
  readonly questions?: readonly EntryQuestion[];
}

export interface EntryAgentOptions {
  readonly browserPath?: string;
  readonly headless?: boolean;
  /** Persistent Chrome profile directory, so a logged-in session survives runs. */
  readonly userDataDir?: string;
  readonly profileDirectory?: string;
  readonly maxSteps?: number;
  /** When false (default) the agent stops at the submit button and reports. */
  readonly allowSubmit?: boolean;
  readonly profile?: EntryProfile;
  readonly settleMs?: number;
}

/** Minimal surface of glassbox's CDP adapter that the agent relies on. */
interface AgentPage {
  goto(url: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  click(selector: string): Promise<void>;
  selectByText(selector: string, text: string, exact?: boolean): Promise<void>;
  evaluate<T>(script: string): Promise<T>;
  waitForTimeout(ms: number): Promise<void>;
}

interface SnapshotField {
  readonly idx: string;
  readonly tag: string;
  readonly type: string;
  readonly name: string;
  readonly label: string;
  readonly text: string;
  readonly value: string;
  readonly options?: readonly string[];
  readonly required: boolean;
  readonly disabled: boolean;
  readonly submit: boolean;
}

interface PageSnapshot {
  readonly title: string;
  readonly url: string;
  readonly text: string;
  readonly fields: readonly SnapshotField[];
}

/**
 * Tags every interactive element with a stable `data-cp-agent` id and returns a
 * compact description. The model picks an id rather than inventing a selector,
 * which removes the usual source of automation failure.
 */
const SNAPSHOT_SCRIPT = `(() => {
  const out = [];
  const nodes = Array.from(document.querySelectorAll('input,textarea,select,button,a[href],[role=button]'));
  let i = 0;
  for (const el of nodes) {
    if (i >= 60) break;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const id = 'cp-agent-' + i++;
    el.setAttribute('data-cp-agent', id);
    const labelEl = el.closest('label') ||
      (el.id ? document.querySelector('label[for="' + el.id + '"]') : null);
    const hint = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim();
    const text = (el.innerText || '').replace(/\\s+/g, ' ').trim();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const name = el.getAttribute('name') || '';
    out.push({
      idx: id,
      tag: el.tagName.toLowerCase(),
      type: type,
      name: name,
      label: ((labelEl && labelEl.innerText) || hint || '').replace(/\\s+/g, ' ').trim().slice(0, 90),
      text: text.slice(0, 90),
      value: String(el.value || '').slice(0, 90),
      options: el.tagName === 'SELECT' ? Array.from(el.options).slice(0, 15).map(o => o.text.trim()) : undefined,
      required: !!el.required,
      disabled: !!el.disabled,
      submit: type === 'submit' || /submit|enter now|confirm|complete entry|finish/i.test(text + ' ' + type + ' ' + name)
    });
  }
  return {
    title: document.title,
    url: location.href,
    text: (document.body ? document.body.innerText : '').slice(0, 6000),
    fields: out
  };
})()`;

const ACTION_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['fill', 'click', 'select', 'done', 'refuse'] },
    target: { type: ['string', 'null'] },
    value: { type: ['string', 'null'] },
    reason: { type: 'string' },
  },
  required: ['action', 'target', 'value', 'reason'],
  additionalProperties: false,
};

const ENTRY_SYSTEM_PROMPT =
  'You operate a real browser to enter a UK competition. You always answer with a single JSON action. ' +
  'You never invent personal data and you never bypass a login, CAPTCHA or age gate.';

export function resolveEntryBrowserPath(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const configured = env['CHROME_PATH'] ?? env['GLASSBOX_BROWSER_PATH'];
  if (configured) {
    return configured;
  }
  switch (process.platform) {
    case 'darwin':
      return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    case 'win32':
      return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    default:
      return 'google-chrome';
  }
}

export function entryProfileFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): EntryProfile {
  return {
    fullName: env['ENTRY_FULL_NAME'],
    email: env['ENTRY_EMAIL'],
    postcode: env['ENTRY_POSTCODE'],
    phone: env['ENTRY_PHONE'],
    dateOfBirth: env['ENTRY_DATE_OF_BIRTH'],
  };
}

function describeField(field: SnapshotField): string {
  const parts = [
    `idx=${field.idx}`,
    `tag=${field.tag}`,
    field.type ? `type=${field.type}` : '',
    field.name ? `name=${field.name}` : '',
    field.label ? `label="${field.label}"` : '',
    field.text ? `text="${field.text}"` : '',
    field.value ? `value="${field.value}"` : '',
    field.options ? `options=${JSON.stringify(field.options)}` : '',
    field.required ? 'required' : '',
    field.disabled ? 'disabled' : '',
    field.submit ? 'SUBMIT-LIKE' : '',
  ];
  return `- ${parts.filter(Boolean).join(' ')}`;
}

/** One numbered line per question with its known answer; a tie-breaker is labelled. Empty when there are none. */
function describeQuestions(questions: readonly EntryQuestion[]): string {
  if (questions.length === 0) {
    return '';
  }
  const lines = questions.map((item, index) => {
    const label = item.kind === 'tiebreaker' ? 'Tie-breaker' : 'Quiz question';
    return `${index + 1}. ${label}: ${item.question ?? '(not captured)'}\n   Known answer: ${item.answer ?? '(none)'}`;
  });
  return `Quiz questions and known answers:\n${lines.join('\n')}\n`;
}
export function buildEntryPrompt(
  target: EntryTarget,
  snapshot: PageSnapshot,
  profile: EntryProfile,
  allowSubmit: boolean,
  history: readonly EntryStep[],
): string {
  const knownProfile = Object.entries(profile)
    .filter(([, value]) => typeof value === 'string' && value.trim() !== '')
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');

  const steps = history.length
    ? history.map((step) => `  ${step.step}. ${step.action} ${step.target ?? ''} ${step.value ?? ''}`).join('\n')
    : '  (none yet)';

  return `You are entering a competition. Choose the single next action.

Target: ${target.url}
Page title: ${snapshot.title}
${describeQuestions(target.questions ?? [])}
Personal details you may type (use these exact values, nothing else):
${knownProfile || '  (none provided)'}

Interactive elements:
${snapshot.fields.map(describeField).join('\n') || '  (none)'}

Steps already taken:
${steps}

Visible page text (may be truncated):
${snapshot.text}

Rules:
- "fill" sets a text field, "select" picks a dropdown option by its visible text, "click" presses a button/link.
- Use target = the idx value, e.g. "cp-agent-4".
- Use each known answer only for its own question.
- Fill every required field you can from the personal details above. Never invent a name, email, phone, date of birth or postcode.
- If a required field needs data that is not provided above, answer "refuse" and explain.
- If asked to log in, create an account, solve a CAPTCHA or pass an age/ID check, answer "refuse".
- ${allowSubmit ? 'When every required field is filled, click the submit button, then answer "done".' : 'Click field labels and fill, but never press a SUBMIT-LIKE control. When everything else is done, answer "done".'}
- Answer "done" as soon as the form is complete and the entry would be submitted next.
- reason is one short sentence explaining the choice.`;
}

interface EntryAction {
  readonly action: 'fill' | 'click' | 'select' | 'done' | 'refuse';
  readonly target: string | null;
  readonly value: string | null;
  readonly reason: string;
}

function parseAction(content: string): EntryAction {
  const cleaned = content.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('Entry model did not return a JSON action');
  }

  const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Entry model returned a non-object action');
  }
  const record = parsed as Record<string, unknown>;
  const action = record['action'];
  const reason = typeof record['reason'] === 'string' ? record['reason'].slice(0, 200) : '';
  const target = typeof record['target'] === 'string' ? record['target'].trim() : '';
  const value = typeof record['value'] === 'string' ? record['value'] : null;

  if (action === 'done' || action === 'refuse') {
    return { action, target: null, value: null, reason };
  }
  if (action !== 'fill' && action !== 'click' && action !== 'select') {
    throw new Error(`Unknown entry action: ${String(action)}`);
  }
  if (!target) {
    throw new Error(`Entry action "${action}" had no target`);
  }
  return { action, target, value, reason };
}

function selectorFor(idx: string): string {
  if (!/^cp-agent-\d+$/.test(idx)) {
    throw new Error(`Refusing to act on an unknown element id: ${idx}`);
  }
  return `[data-cp-agent="${idx}"]`;
}

function isSubmitField(snapshot: PageSnapshot, idx: string): boolean {
  return snapshot.fields.some((field) => field.idx === idx && field.submit);
}

/** What to tell the user when a competition is entered by email, not through a form. */
export function mailtoEntryMessage(url: string): string {
  const canonical = tryCanonicalizeUrl(url) ?? url;
  const parts = parseMailto(canonical);
  const address = parts?.address ?? canonical;
  const subject = parts?.subject ? ` with the subject "${parts.subject}"` : '';
  return (
    `This competition is entered by email, so there is no web form to fill in and no browser was opened. ` +
    `Send an email to ${address}${subject}. The listing description has what to include.`
  );
}

/**
 * Opens a competition in a real Chrome session and fills it in.
 *
 * By default the agent stops at the submit button: what it would send is
 * reported so the entry can be reviewed before anything is committed.
 */
export async function enterCompetition(
  target: EntryTarget,
  llm: LlmProvider,
  options: EntryAgentOptions = {},
): Promise<EntryResult> {
  const steps: EntryStep[] = [];
  if (isMailtoLink(target.url)) {
    // An email entry has no web form: opening a browser on it would do nothing useful.
    return { status: 'blocked', message: mailtoEntryMessage(target.url), steps, finalUrl: null };
  }
  const maxSteps = options.maxSteps ?? 20;
  const allowSubmit = options.allowSubmit === true;
  const settleMs = options.settleMs ?? 500;
  const profile = options.profile ?? {};
  const browserPath = options.browserPath ?? resolveEntryBrowserPath();

  let adapter: AgentPage | null = null;
  let connection: { close?: () => void } | null = null;
  let browserProcess: { kill: () => boolean } | null = null;
  let finalUrl: string | null = null;

  const finish = (status: EntryStatus, message: string): EntryResult => ({
    status,
    message,
    steps,
    finalUrl,
  });

  try {
    const glassbox = await import('@mechris3/glassbox');
    const browser = await glassbox.launchBrowser({
      browserPath,
      headless: options.headless ?? false,
      userDataDir: options.userDataDir,
      profileDirectory: options.profileDirectory,
      windowSize: { width: 1280, height: 900 },
    });
    browserProcess = browser.process;

    const cdp = await glassbox.CDPConnection.connect(browser.wsEndpoint);
    connection = cdp;

    const targets = new glassbox.TargetDomain(cdp);
    const { targetId } = await targets.createTarget('about:blank');
    const { sessionId } = await targets.attachToTarget(targetId, true);
    await new glassbox.PageDomain(cdp, sessionId).enable();
    await new glassbox.RuntimeDomain(cdp, sessionId).enable();

    adapter = new glassbox.CDPAdapter(cdp, sessionId) as unknown as AgentPage;
    await adapter.goto(target.url);
    await adapter.waitForTimeout(settleMs);

    for (let step = 1; step <= maxSteps; step += 1) {
      const snapshot = await adapter.evaluate<PageSnapshot>(SNAPSHOT_SCRIPT);
      finalUrl = snapshot.url;

      if (snapshot.fields.length === 0) {
        return finish(
          'no-form',
          'No entry form was found on the page. It may need opening in a tab first, or the ' +
            'competition may have closed.',
        );
      }

      const content = await llm.complete({
        system: ENTRY_SYSTEM_PROMPT,
        user: buildEntryPrompt(target, snapshot, profile, allowSubmit, steps),
        schema: ACTION_SCHEMA,
        schemaName: 'entry_action',
        temperature: 0.1,
        maxTokens: 600,
        timeoutMs: 180_000,
      });

      const action = parseAction(content);

      if (action.action === 'refuse') {
        steps.push({ step, action: 'refuse', target: null, value: null, reason: action.reason });
        return finish('blocked', action.reason || 'The agent refused to continue.');
      }

      if (action.action === 'done') {
        steps.push({ step, action: 'done', target: null, value: null, reason: action.reason });
        return finish(
          allowSubmit ? 'submitted' : 'ready-to-submit',
          allowSubmit
            ? 'The form was completed and submitted.'
            : 'The form is filled in and waiting at the submit button. Nothing was submitted.',
        );
      }

      if (action.target === null) {
        steps.push({
          step,
          action: action.action,
          target: null,
          value: null,
          reason: 'The model chose an action without a target element.',
        });
        return finish('failed', 'The entry agent produced an action without a target.');
      }

      if (action.action === 'click' && !allowSubmit && isSubmitField(snapshot, action.target)) {
        steps.push({
          step,
          action: 'click',
          target: action.target,
          value: null,
          reason: 'Stopped before pressing submit (allowSubmit is off).',
        });
        return finish(
          'ready-to-submit',
          'The form is filled in and the agent stopped at the submit button. Nothing was submitted.',
        );
      }

      const selector = selectorFor(action.target);
      try {
        if (action.action === 'fill') {
          await adapter.fill(selector, action.value ?? '');
        } else if (action.action === 'select') {
          await adapter.selectByText(selector, action.value ?? '', false);
        } else {
          await adapter.click(selector);
        }
      } catch (error) {
        steps.push({
          step,
          action: action.action,
          target: action.target,
          value: action.value,
          reason: `Failed: ${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }

      steps.push({
        step,
        action: action.action,
        target: action.target,
        value: action.value,
        reason: action.reason,
      });
      await adapter.waitForTimeout(settleMs);
    }

    return finish(
      'blocked',
      `Stopped after ${maxSteps} steps without reaching a submit button. Review the transcript.`,
    );
  } catch (error) {
    return finish('failed', error instanceof Error ? error.message : String(error));
  } finally {
    try {
      connection?.close?.();
    } catch {
      // Detaching is best-effort; the browser is killed below regardless.
    }
    try {
      browserProcess?.kill();
    } catch {
      // Nothing left to clean up.
    }
  }
}

/**
 * Polling worker for the capture spool. Every tick lists pending/ (names only) and claims files
 * into the free slots, so the model sees at most `concurrency` captures at once however many
 * pages arrive. Each state change is reported to ingest-api (best effort); the spool file stays
 * the source of truth and a restart re-reports every file.
 */
import type { CaptureListingRef, CaptureReportEvent, CaptureResult } from '@comperflow/shared-models';
import { describe } from './http-kit';
import type { IngestClient } from './ingest-client';
import { toReportEvent, type Spool, type SpoolRecord } from './spool';

/** Concurrency when LLM_CONCURRENCY says nothing usable: one capture at a time. */
export const DEFAULT_LLM_CONCURRENCY = 1;
/** Upper bound on LLM_CONCURRENCY, so a typo cannot flood the model. */
const MAX_LLM_CONCURRENCY = 32;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function positiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * `LLM_CONCURRENCY` as a positive integer, or 1 when it is unset, blank or not a number.
 * Anything above MAX_LLM_CONCURRENCY is clamped rather than refused.
 */
export function resolveLlmConcurrency(raw: string | undefined = process.env['LLM_CONCURRENCY']): number {
  return Math.min(positiveInt(raw, DEFAULT_LLM_CONCURRENCY), MAX_LLM_CONCURRENCY);
}
export const resolveMaxAttempts = (raw: string | undefined = process.env['CAPTURE_MAX_ATTEMPTS']): number =>
  positiveInt(raw, 3);
export const resolveRetryDelayMs = (raw: string | undefined = process.env['CAPTURE_RETRY_DELAY_MS']): number =>
  positiveInt(raw, 60_000);
export const resolveDoneRetentionMs = (raw: string | undefined = process.env['SPOOL_DONE_RETENTION_DAYS']): number =>
  positiveInt(raw, 7) * DAY_MS;
export const resolvePollMs = (raw: string | undefined = process.env['SPOOL_POLL_MS']): number =>
  positiveInt(raw, 2_000);

/** Sends report rows to ingest-api. Never throws: a missed report heals at the next startup. */
export interface CaptureReporter {
  report(event: CaptureReportEvent): Promise<void>;
  /** True when ingest-api confirmed the row is gone. */
  clear(id: string): Promise<boolean>;
}

export function createCaptureReporter(
  client: Pick<IngestClient, 'reportCapture' | 'clearCapture'>,
  options: {
    readonly tries?: number;
    readonly backoffMs?: number;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly log?: (message: string) => void;
  } = {},
): CaptureReporter {
  const tries = options.tries ?? 3;
  const backoffMs = options.backoffMs ?? 500;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const log = options.log ?? (() => undefined);

  async function attempt(what: string, send: () => Promise<unknown>): Promise<boolean> {
    for (let index = 1; index <= tries; index += 1) {
      try {
        await send();
        return true;
      } catch (error) {
        if (index === tries) {
          log(`Capture report (${what}) not delivered: ${describe(error)}`);
          return false;
        }
        await sleep(backoffMs * 2 ** (index - 1));
      }
    }
    return false;
  }

  return {
    report: async (event) => {
      await attempt(`${event.id} ${event.status}`, () => client.reportCapture(event));
    },
    clear: (id) => attempt(`${id} clear`, () => client.clearCapture(id)),
  };
}

export interface SpoolWorkerOptions {
  readonly spool: Spool;
  readonly process: (page: SpoolRecord['page']) => Promise<CaptureResult>;
  readonly reporter: CaptureReporter;
  readonly concurrency?: number;
  readonly maxAttempts?: number;
  readonly retryDelayMs?: number;
  readonly doneRetentionMs?: number;
  readonly pollMs?: number;
  readonly now?: () => number;
  readonly log?: (message: string) => void;
}

export interface SpoolWorker {
  /** Recovers files left in processing/, starts polling, then re-reports every file and sweeps done/. */
  start(): Promise<void>;
  stop(): void;
  /** Claims eligible files into the free slots and starts them. Does not wait for them to finish. */
  tick(): Promise<void>;
  /** Resolves when no capture is in flight. */
  idle(): Promise<void>;
}

/** A capture failed when the model call threw, or every listing it found was rejected. */
function isFailure(result: CaptureResult): boolean {
  return result.captured.length === 0 && result.errors.length > 0;
}

export function createSpoolWorker(options: SpoolWorkerOptions): SpoolWorker {
  const { spool, reporter } = options;
  const concurrency = options.concurrency ?? resolveLlmConcurrency();
  const maxAttempts = options.maxAttempts ?? resolveMaxAttempts();
  const retryDelayMs = options.retryDelayMs ?? resolveRetryDelayMs();
  const doneRetentionMs = options.doneRetentionMs ?? resolveDoneRetentionMs();
  const pollMs = options.pollMs ?? resolvePollMs();
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);
  const inFlight = new Set<Promise<void>>();
  let timer: NodeJS.Timeout | null = null;
  let sweepTimer: NodeJS.Timeout | null = null;
  let ticking = false;

  const send = (record: SpoolRecord): Promise<void> => reporter.report(toReportEvent(record, new Date(now()).toISOString()));

  async function failOrRetry(name: string, record: SpoolRecord, error: string, warnings: readonly string[]): Promise<void> {
    const attempts = record.attempts + 1;
    if (attempts < maxAttempts) {
      const next: SpoolRecord = { ...record, status: 'pending', attempts, error, warnings };
      await spool.retry(name, next, now() + retryDelayMs * attempts);
      log(`Capture ${record.id} failed (attempt ${attempts}/${maxAttempts}), will retry: ${error}`);
      await send(next);
      return;
    }
    const failed: SpoolRecord = { ...record, status: 'failed', attempts, error, warnings };
    await spool.fail(name, failed);
    log(`Capture ${record.id} failed for good after ${attempts} attempts: ${error}`);
    await send(failed);
  }

  async function run(name: string): Promise<void> {
    const record = await spool.read('processing', name);
    if (!record) {
      return;
    }
    await send({ ...record, status: 'processing' });
    let result: CaptureResult;
    try {
      result = await options.process(record.page);
    } catch (error) {
      await failOrRetry(name, record, describe(error), []);
      return;
    }
    const notSaved = result.errors.map((message) => `Not saved: ${message}`);
    const warnings = [...result.warnings, ...notSaved];
    const classified: SpoolRecord = { ...record, pageType: result.pageType, pageReason: result.reason || null, pageSignals: result.forumSignals };
    if (isFailure(result)) {
      await failOrRetry(name, classified, result.errors.join('; '), warnings);
      return;
    }
    const competitions: CaptureListingRef[] = result.captured.map((item) => ({
      competitionId: item.competitionId,
      title: item.title,
      url: item.url,
      decision: item.decision,
    }));
    const done: SpoolRecord = { ...classified, status: 'done', error: null, competitions, warnings };
    await spool.complete(name, done);
    await send(done);
  }

  function launch(name: string): void {
    const job: Promise<void> = run(name)
      .catch((error: unknown) => log(`Capture spool: ${name} could not be processed: ${describe(error)}`))
      .finally(() => {
        inFlight.delete(job);
      });
    inFlight.add(job);
  }

  async function tick(): Promise<void> {
    if (ticking || inFlight.size >= concurrency) {
      return;
    }
    ticking = true;
    try {
      for (const name of await spool.listPending(now())) {
        if (inFlight.size >= concurrency) {
          break;
        }
        if (await spool.claim(name)) {
          launch(name);
        }
      }
    } finally {
      ticking = false;
    }
  }

  async function reconcile(): Promise<void> {
    for (const file of await spool.listAll()) {
      const record = await spool.read(file.dir, file.name);
      if (record) {
        await send({ ...record, status: file.dir });
      }
    }
  }

  async function sweep(): Promise<void> {
    const removed = await spool.sweepDone(doneRetentionMs);
    if (removed > 0) {
      log(`Capture spool: removed ${removed} finished file(s) past retention`);
    }
  }

  const guarded = (what: string, task: () => Promise<void>): void => {
    task().catch((error: unknown) => log(`Capture spool ${what} failed: ${describe(error)}`));
  };

  return {
    async start() {
      if (timer) {
        return;
      }
      await spool.recover();
      // Re-report before polling starts, so a late pending event cannot overwrite a newer done/failed row.
      await reconcile();
      timer = setInterval(() => guarded('poll', tick), pollMs);
      timer.unref();
      sweepTimer = setInterval(() => guarded('sweep', sweep), HOUR_MS);
      sweepTimer.unref();
      await sweep();
    },
    stop() {
      for (const handle of [timer, sweepTimer]) {
        if (handle) {
          clearInterval(handle);
        }
      }
      timer = null;
      sweepTimer = null;
    },
    tick,
    async idle() {
      while (inFlight.size > 0) {
        await Promise.all([...inFlight]);
      }
    },
  };
}

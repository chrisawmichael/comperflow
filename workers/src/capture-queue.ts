/**
 * FIFO queue in front of the capture pipeline.
 *
 * The local model serves one request at a time in practice, so a burst of tabs captured at once
 * must not reach LM Studio in parallel: they wait in arrival order and each runs to completion.
 * p-limit keeps the order its `limit()` calls were made in, so the first capture sent is the
 * first one answered. The HTTP request that enqueued a capture stays open until its own task
 * settles, which is how the extension still gets that capture's success or error reply.
 */
import pLimit from 'p-limit';

/** Concurrency when LLM_CONCURRENCY says nothing usable: one capture at a time. */
export const DEFAULT_LLM_CONCURRENCY = 1;

/** Upper bound on LLM_CONCURRENCY, so a typo cannot flood the model. */
const MAX_LLM_CONCURRENCY = 32;

/**
 * `LLM_CONCURRENCY` as a positive integer, or 1 when it is unset, blank or not a number.
 * Anything above MAX_LLM_CONCURRENCY is clamped rather than refused.
 */
export function resolveLlmConcurrency(raw: string | undefined = process.env['LLM_CONCURRENCY']): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, MAX_LLM_CONCURRENCY) : DEFAULT_LLM_CONCURRENCY;
}

export interface CaptureQueue {
  /** Queues `task` and resolves or rejects with its own outcome. Never reorders. */
  run<T>(task: () => Promise<T>): Promise<T>;
}

export interface CaptureQueueOptions {
  /** Defaults to `resolveLlmConcurrency()`. */
  readonly concurrency?: number;
  readonly log?: (message: string) => void;
}

export function createCaptureQueue(options: CaptureQueueOptions = {}): CaptureQueue {
  const concurrency = options.concurrency ?? resolveLlmConcurrency();
  const log = options.log ?? (() => undefined);
  const limit = pLimit(concurrency);
  // Counted here rather than read from p-limit so the lines show the queue this service owns.
  let active = 0;
  let waiting = 0;

  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      waiting += 1;
      log(`[Queue] Enqueued (active: ${active}, waiting: ${waiting})`);
      return limit(async () => {
        waiting -= 1;
        active += 1;
        log(`[Queue] Started (active: ${active}, waiting: ${waiting})`);
        try {
          return await task();
        } finally {
          active -= 1;
          log(`[Queue] Finished (active: ${active}, waiting: ${waiting})`);
        }
      });
    },
  };
}

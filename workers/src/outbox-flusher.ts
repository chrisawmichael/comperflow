/**
 * Delivers drafts to ingest-api through the outbox. `submit` tries once and
 * either returns the response or throws DraftQueuedError (the draft is safe on
 * disk and the flush loop retries it). Retrying is safe because ingest-api's
 * URL-hash dedup answers `duplicate` for a draft it already stored.
 */
import type { IngestCompetitionPayload, IngestCompetitionResponse } from '@comp-pulse/shared-models';
import { describe } from './http-kit';
import { ingestIdempotencyKey } from './ingest-validate';
import { IngestClientError, type IngestClient } from './ingest-client';
import type { Outbox, OutboxCounts, OutboxEntry, OutboxForum } from './outbox';

export const BASE_BACKOFF_MS = 5_000;
export const MAX_BACKOFF_MS = 5 * 60_000;
const FLUSH_INTERVAL_MS = 5_000;

/** Delay before attempt number `attempts + 1`: 5 s, doubling, capped at 5 min. */
export function backoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
}

/** The draft was not delivered now but is stored and will be retried. */
export class DraftQueuedError extends Error {
  constructor(
    readonly key: string,
    readonly reason: string,
  ) {
    super(`Draft queued for retry: ${reason}`);
    this.name = 'DraftQueuedError';
  }
}

export interface SubmitContext {
  readonly forum: OutboxForum | null;
}

export interface DraftSubmitter {
  submit(payload: IngestCompetitionPayload, context: SubmitContext): Promise<IngestCompetitionResponse>;
  counts(): Promise<OutboxCounts>;
}

export interface FlushResult {
  readonly delivered: number;
  readonly retried: number;
  readonly dead: number;
}

export interface OutboxSubmitter extends DraftSubmitter {
  start(): void;
  stop(): void;
  flushOnce(): Promise<FlushResult>;
}

export function createOutboxSubmitter(options: {
  readonly outbox: Outbox;
  readonly client: IngestClient;
  readonly now?: () => number;
  readonly intervalMs?: number;
  readonly log?: (message: string) => void;
}): OutboxSubmitter {
  const { outbox, client } = options;
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);
  const inFlight = new Set<string>();
  let timer: NodeJS.Timeout | null = null;
  let flushing = false;

  /** One delivery attempt. Returns the response, or null when the entry stays queued or went dead. */
  async function deliver(entry: OutboxEntry): Promise<{ response: IngestCompetitionResponse } | { error: unknown }> {
    try {
      const response = await client.postDraft(entry.payload, entry.key);
      await outbox.markDelivered(entry.key);
      return { response };
    } catch (error) {
      if (error instanceof IngestClientError && !error.retryable) {
        await outbox.markDead(entry.key, error.message);
        log(`Outbox: draft ${entry.key.slice(0, 12)} rejected permanently (${error.status}): ${error.message}`);
      } else {
        const attempts = entry.attempts + 1;
        await outbox.markRetry(entry.key, attempts, now() + backoffMs(attempts), describe(error));
      }
      return { error };
    }
  }

  /** After a flushed delivery: link the forum thread and fill gaps on a matched listing, best effort. */
  async function afterDelivery(entry: OutboxEntry, response: IngestCompetitionResponse): Promise<void> {
    if (response.decision !== 'inserted') {
      try {
        await client.fillGaps({ competitionId: response.competitionId, draft: entry.payload.draft });
      } catch (error) {
        log(`Outbox: could not fill gaps on ${response.competitionId}: ${describe(error)}`);
      }
    }
    if (entry.forum) {
      try {
        await client.attachForum({
          competitionId: response.competitionId,
          forumSlug: entry.forum.slug,
          forumName: entry.forum.name,
          threadUrl: entry.forum.threadUrl,
          threadTitle: entry.forum.threadTitle,
        });
      } catch (error) {
        log(`Outbox: could not link forum thread for ${response.competitionId}: ${describe(error)}`);
      }
    }
  }

  async function flushOnce(): Promise<FlushResult> {
    let delivered = 0;
    let retried = 0;
    let dead = 0;
    for (const entry of await outbox.due(now())) {
      if (inFlight.has(entry.key)) {
        continue;
      }
      inFlight.add(entry.key);
      try {
        const result = await deliver(entry);
        if ('response' in result) {
          delivered += 1;
          await afterDelivery(entry, result.response);
        } else if (result.error instanceof IngestClientError && !result.error.retryable) {
          dead += 1;
        } else {
          retried += 1;
          // ingest-api is down or throttling: later entries would fail the same way.
          break;
        }
      } finally {
        inFlight.delete(entry.key);
      }
    }
    return { delivered, retried, dead };
  }

  return {
    async submit(payload, context) {
      const key = ingestIdempotencyKey(payload.draft);
      const entry = await outbox.enqueue(key, payload, context.forum);
      if (inFlight.has(key)) {
        throw new DraftQueuedError(key, 'a delivery of this draft is already in progress');
      }
      inFlight.add(key);
      try {
        const result = await deliver(entry);
        if ('response' in result) {
          return result.response;
        }
        if (result.error instanceof IngestClientError && !result.error.retryable) {
          throw result.error;
        }
        throw new DraftQueuedError(key, describe(result.error));
      } finally {
        inFlight.delete(key);
      }
    },
    counts: () => outbox.counts(),
    flushOnce,
    start() {
      if (timer) {
        return;
      }
      timer = setInterval(() => {
        if (flushing) {
          return;
        }
        flushing = true;
        flushOnce()
          .catch((error: unknown) => log(`Outbox flush failed: ${describe(error)}`))
          .finally(() => {
            flushing = false;
          });
      }, options.intervalMs ?? FLUSH_INTERVAL_MS);
      timer.unref();
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}

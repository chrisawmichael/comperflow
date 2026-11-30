/**
 * Durable outbox for drafts waiting to reach ingest-api: a directory with one
 * JSON file per draft. The file name is the idempotency key, so enqueueing the
 * same draft twice leaves one entry. Writes are atomic (temp file, then rename).
 */
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IngestCompetitionPayload } from '@comp-pulse/shared-models';

/** Forum thread a draft came from, kept so the flusher can link it after delivery. */
export interface OutboxForum {
  readonly slug: string;
  readonly name: string;
  readonly threadUrl: string;
  readonly threadTitle?: string;
}

export interface OutboxEntry {
  readonly key: string;
  readonly payload: IngestCompetitionPayload;
  readonly forum: OutboxForum | null;
  readonly createdAt: number;
  readonly attempts: number;
  /** Epoch milliseconds. The entry is not retried before this. */
  readonly nextAttemptAt: number;
  readonly lastError: string | null;
}

export interface OutboxCounts {
  readonly pending: number;
  readonly dead: number;
}

export interface Outbox {
  enqueue(key: string, payload: IngestCompetitionPayload, forum: OutboxForum | null): Promise<OutboxEntry>;
  get(key: string): Promise<OutboxEntry | null>;
  /** Entries whose next attempt time has passed, oldest first. */
  due(now: number): Promise<OutboxEntry[]>;
  markDelivered(key: string): Promise<void>;
  markRetry(key: string, attempts: number, nextAttemptAt: number, error: string): Promise<void>;
  markDead(key: string, error: string): Promise<void>;
  counts(): Promise<OutboxCounts>;
}

const DEAD_SUFFIX = '.dead.json';
const KEY_PATTERN = /^[0-9a-f]{64}$/;

const isPending = (name: string): boolean => name.endsWith('.json') && !name.endsWith(DEAD_SUFFIX);

function isEntry(value: unknown): value is OutboxEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Partial<OutboxEntry>;
  return (
    typeof entry.key === 'string' &&
    typeof entry.payload === 'object' &&
    entry.payload !== null &&
    typeof entry.attempts === 'number' &&
    typeof entry.nextAttemptAt === 'number' &&
    typeof entry.createdAt === 'number'
  );
}

export function createOutbox(options: { readonly dir: string; readonly now?: () => number }): Outbox {
  const { dir } = options;
  const now = options.now ?? Date.now;
  const ready = mkdir(dir, { recursive: true });

  const pathFor = (key: string): string => {
    if (!KEY_PATTERN.test(key)) {
      throw new Error('Outbox keys must be SHA-256 hex digests');
    }
    return join(dir, `${key}.json`);
  };

  async function write(path: string, entry: OutboxEntry): Promise<void> {
    await ready;
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(entry), 'utf8');
    await rename(temp, path);
  }

  async function read(path: string): Promise<OutboxEntry | null> {
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (isEntry(parsed)) {
        return parsed;
      }
    } catch {
      // Falls through to quarantine.
    }
    // A corrupt file is kept for inspection and never blocks the queue.
    await rename(path, path.replace(/\.json$/, DEAD_SUFFIX)).catch(() => undefined);
    return null;
  }

  async function list(): Promise<string[]> {
    await ready;
    return (await readdir(dir)).filter(isPending);
  }

  return {
    async enqueue(key, payload, forum) {
      const entry: OutboxEntry = {
        key,
        payload,
        forum,
        createdAt: now(),
        attempts: 0,
        nextAttemptAt: now(),
        lastError: null,
      };
      await write(pathFor(key), entry);
      return entry;
    },
    get: (key) => read(pathFor(key)),
    async due(at) {
      const entries: OutboxEntry[] = [];
      for (const name of await list()) {
        const entry = await read(join(dir, name));
        if (entry && entry.nextAttemptAt <= at) {
          entries.push(entry);
        }
      }
      return entries.sort((a, b) => a.createdAt - b.createdAt);
    },
    async markDelivered(key) {
      await unlink(pathFor(key)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') {
          throw error;
        }
      });
    },
    async markRetry(key, attempts, nextAttemptAt, error) {
      const path = pathFor(key);
      const entry = await read(path);
      if (entry) {
        await write(path, { ...entry, attempts, nextAttemptAt, lastError: error });
      }
    },
    async markDead(key, error) {
      const path = pathFor(key);
      const entry = await read(path);
      if (entry) {
        await write(path.replace(/\.json$/, DEAD_SUFFIX), { ...entry, lastError: error });
        await unlink(path).catch(() => undefined);
      }
    },
    async counts() {
      await ready;
      const names = await readdir(dir);
      return {
        pending: names.filter(isPending).length,
        dead: names.filter((name) => name.endsWith(DEAD_SUFFIX)).length,
      };
    },
  };
}

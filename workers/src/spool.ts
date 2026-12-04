/**
 * File spool for captured pages: one JSON file per capture, moved between four directories
 * (pending, processing, done, failed). The file name carries what the poller needs so a plain
 * listing never reads a file: `<eligibleAt, 13 digits>.<sha256 of the page URL>.<capture id>.json`.
 * Sorting names gives FIFO order, the prefix is the time a retry becomes eligible, and the hash
 * segment finds a newer capture of the same page. Writes are atomic (temp file, then rename);
 * a claim is a rename, so two claimers can never both win.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hashCanonicalUrl } from '@comperflow/ingest-core';
import type { CaptureListingRef, CapturePageType, CaptureReportEvent, CaptureStatus, CapturedPage } from '@comperflow/shared-models';

export type SpoolDir = CaptureStatus;
export const SPOOL_DIRS: readonly SpoolDir[] = ['pending', 'processing', 'done', 'failed'];

/** The page as stored: the model-facing text, without the (unused) HTML. */
export type SpoolPage = Required<Pick<CapturedPage, 'url' | 'title' | 'text' | 'textTruncated' | 'framesUnread' | 'capturedAt'>>;

export interface SpoolRecord {
  readonly id: string;
  readonly page: SpoolPage;
  readonly status: CaptureStatus;
  readonly attempts: number;
  readonly error: string | null;
  readonly competitions: readonly CaptureListingRef[];
  readonly warnings: readonly string[];
  /** How the model classified the page; absent until processed (and in files spooled before this field). */
  readonly pageType?: CapturePageType | null;
  readonly pageReason?: string | null;
  readonly pageSignals?: readonly string[];
}

export interface SpoolFile {
  readonly dir: SpoolDir;
  readonly name: string;
}

export interface SubmitResult {
  readonly id: string;
  /** Ids of older pending captures of the same page that this one replaced. */
  readonly superseded: readonly string[];
}

export interface Spool {
  readonly dir: string;
  submit(page: SpoolPage): Promise<SubmitResult>;
  /** Names in pending/ that are eligible at `now`, oldest first. Reads the directory only. */
  listPending(now: number): Promise<string[]>;
  /** Moves a pending file to processing/. Null when another claimer got there first. */
  claim(name: string): Promise<string | null>;
  /** Parses a file. An unparseable file is quarantined into failed/ and null is returned. */
  read(dir: SpoolDir, name: string): Promise<SpoolRecord | null>;
  /** Moves a processing file to done/ (rewritten with `record` when given, so the outcome is kept). */
  complete(name: string, record?: SpoolRecord): Promise<void>;
  /** Writes `record` into pending/ under a delayed name, then removes the processing copy. */
  retry(name: string, record: SpoolRecord, nextEligibleAt: number): Promise<string>;
  /** Writes `record` into failed/, then removes the processing copy. */
  fail(name: string, record: SpoolRecord): Promise<void>;
  recover(): Promise<void>;
  sweepDone(maxAgeMs: number): Promise<number>;
  /** failed/ to pending/ with attempts reset. Null when no failed file has that id. */
  retryFailed(id: string): Promise<SpoolRecord | null>;
  clearFailed(id: string): Promise<boolean>;
  listAll(): Promise<SpoolFile[]>;
  counts(): Promise<Record<SpoolDir, number>>;
}

const TMP_MAX_AGE_MS = 60 * 60_000;
const PREFIX_WIDTH = 13;

const isEnoent = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
const isSpoolName = (name: string): boolean => name.endsWith('.json');

export function urlHash(url: string): string {
  try {
    return hashCanonicalUrl(url);
  } catch {
    return createHash('sha256').update(url, 'utf8').digest('hex');
  }
}

export function spoolName(eligibleAt: number, hash: string, id: string): string {
  return `${String(Math.max(0, Math.trunc(eligibleAt))).padStart(PREFIX_WIDTH, '0')}.${hash}.${id}.json`;
}

/** `[eligibleAt prefix, hash, id]`, or null when the name is not a spool name. */
function parseName(name: string): { prefix: string; hash: string; id: string } | null {
  const parts = name.split('.');
  if (parts.length !== 4 || parts[3] !== 'json') {
    return null;
  }
  return { prefix: parts[0], hash: parts[1], id: parts[2] };
}

function isRecord(value: unknown): value is SpoolRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Partial<SpoolRecord>;
  const page = record.page as Partial<SpoolPage> | undefined;
  return (
    typeof record.id === 'string' &&
    typeof record.attempts === 'number' &&
    typeof page === 'object' &&
    page !== null &&
    typeof page.url === 'string' &&
    typeof page.title === 'string' &&
    typeof page.text === 'string'
  );
}

/** The report row for a spool record. Page text is sent for failed captures only. */
export function toReportEvent(record: SpoolRecord, updatedAt: string): CaptureReportEvent {
  return {
    id: record.id,
    pageUrl: record.page.url,
    pageTitle: record.page.title,
    entryUrl: record.competitions[0]?.url ?? null,
    pageType: record.pageType ?? null,
    pageReason: record.pageReason ?? null,
    pageSignals: record.pageSignals ?? [],
    capturedAt: record.page.capturedAt,
    status: record.status,
    attempts: record.attempts,
    error: record.error,
    competitions: record.competitions,
    warnings: record.warnings,
    ...(record.status === 'failed' ? { pageText: record.page.text } : {}),
    updatedAt,
  };
}

export function createSpool(options: {
  readonly dir: string;
  readonly now?: () => number;
  /** Called with the failed record written for an unreadable file, so it can be reported. */
  readonly onQuarantine?: (record: SpoolRecord) => void;
}): Spool {
  const { dir } = options;
  const now = options.now ?? Date.now;
  const path = (where: SpoolDir, name: string): string => join(dir, where, name);
  let ready: Promise<unknown> | null = null;

  function ensureDirs(): Promise<unknown> {
    ready ??= Promise.all(SPOOL_DIRS.map((where) => mkdir(join(dir, where), { recursive: true }))).catch((error: unknown) => {
      ready = null;
      throw error;
    });
    return ready;
  }

  async function names(where: SpoolDir): Promise<string[]> {
    await ensureDirs();
    return (await readdir(join(dir, where))).filter(isSpoolName).sort();
  }

  async function write(where: SpoolDir, name: string, record: SpoolRecord): Promise<void> {
    await ensureDirs();
    const target = path(where, name);
    const temp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(temp, JSON.stringify(record), 'utf8');
    await rename(temp, target);
  }

  async function remove(where: SpoolDir, name: string): Promise<void> {
    try {
      await unlink(path(where, name));
    } catch (error) {
      if (!isEnoent(error)) {
        throw error;
      }
    }
  }

  /** Quarantines an unreadable file: the raw bytes stay as `.corrupt`, a failed record explains why. */
  async function quarantine(where: SpoolDir, name: string, reason: string): Promise<void> {
    const parsed = parseName(name);
    const record: SpoolRecord = {
      id: parsed?.id ?? randomUUID(),
      page: { url: `spool-file:${name}`, title: name, text: '', textTruncated: false, framesUnread: 0, capturedAt: new Date(now()).toISOString() },
      status: 'failed',
      attempts: 0,
      error: `Unreadable spool file: ${reason}`,
      competitions: [],
      warnings: [],
    };
    const failedName = spoolName(now(), urlHash(name), record.id);
    try {
      await rename(path(where, name), path('failed', `${failedName}.corrupt`));
    } catch (error) {
      if (!isEnoent(error)) {
        throw error;
      }
    }
    await write('failed', failedName, record);
    options.onQuarantine?.(record);
  }

  async function findFailed(id: string): Promise<string | null> {
    return (await names('failed')).find((name) => parseName(name)?.id === id) ?? null;
  }

  async function removeStaleTemp(where: SpoolDir): Promise<void> {
    for (const name of await readdir(join(dir, where))) {
      if (!name.endsWith('.tmp')) {
        continue;
      }
      try {
        if (now() - (await stat(path(where, name))).mtimeMs > TMP_MAX_AGE_MS) {
          await remove(where, name);
        }
      } catch (error) {
        if (!isEnoent(error)) {
          throw error;
        }
      }
    }
  }

  return {
    dir,

    async submit(page) {
      const id = randomUUID();
      const hash = urlHash(page.url);
      const name = spoolName(now(), hash, id);
      const record: SpoolRecord = { id, page, status: 'pending', attempts: 0, error: null, competitions: [], warnings: [] };
      await write('pending', name, record);
      const superseded: string[] = [];
      for (const other of await names('pending')) {
        const parsed = parseName(other);
        // Only older files go: two interleaved submits of one page then leave exactly one survivor.
        if (other < name && parsed?.hash === hash) {
          await remove('pending', other);
          superseded.push(parsed.id);
        }
      }
      return { id, superseded };
    },

    async listPending(at) {
      const limit = String(Math.trunc(at)).padStart(PREFIX_WIDTH, '0');
      return (await names('pending')).filter((name) => name.slice(0, PREFIX_WIDTH) <= limit);
    },

    async claim(name) {
      await ensureDirs();
      try {
        await rename(path('pending', name), path('processing', name));
        return name;
      } catch (error) {
        if (isEnoent(error)) {
          return null;
        }
        throw error;
      }
    },

    async read(where, name) {
      let raw: string;
      try {
        raw = await readFile(path(where, name), 'utf8');
      } catch (error) {
        if (isEnoent(error)) {
          return null;
        }
        throw error;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (isRecord(parsed)) {
          return parsed;
        }
        await quarantine(where, name, 'not a capture record');
      } catch (error) {
        if (error instanceof SyntaxError) {
          await quarantine(where, name, error.message);
        } else {
          throw error;
        }
      }
      return null;
    },

    async complete(name, record) {
      if (record) {
        await write('done', name, record);
        await remove('processing', name);
        return;
      }
      await rename(path('processing', name), path('done', name));
    },

    async retry(name, record, nextEligibleAt) {
      const parsed = parseName(name);
      const next = spoolName(nextEligibleAt, parsed?.hash ?? urlHash(record.page.url), record.id);
      // The new copy exists before the old one goes: a crash in between leaves a duplicate for recover().
      await write('pending', next, record);
      await remove('processing', name);
      return next;
    },

    async fail(name, record) {
      await write('failed', name, record);
      await remove('processing', name);
    },

    async recover() {
      // A processing file whose id already sits in pending/, done/ or failed/ is a leftover of a crash
      // between writing the outcome and removing the claim, so it is dropped instead of run again.
      const settledIds = new Set<string | undefined>();
      for (const where of ['pending', 'done', 'failed'] as const) {
        for (const name of await names(where)) {
          settledIds.add(parseName(name)?.id);
        }
      }
      for (const name of await names('processing')) {
        if (settledIds.has(parseName(name)?.id)) {
          await remove('processing', name);
        } else {
          await rename(path('processing', name), path('pending', name));
        }
      }
      for (const where of SPOOL_DIRS) {
        await removeStaleTemp(where);
      }
    },

    async sweepDone(maxAgeMs) {
      let removed = 0;
      for (const name of await names('done')) {
        try {
          if (now() - (await stat(path('done', name))).mtimeMs > maxAgeMs) {
            await remove('done', name);
            removed += 1;
          }
        } catch (error) {
          if (!isEnoent(error)) {
            throw error;
          }
        }
      }
      return removed;
    },

    async retryFailed(id) {
      const name = await findFailed(id);
      const record = name ? await this.read('failed', name) : null;
      if (!name || !record || record.id !== id) {
        return null;
      }
      const reset: SpoolRecord = { ...record, status: 'pending', attempts: 0, error: null };
      await write('pending', spoolName(now(), urlHash(record.page.url), id), reset);
      await remove('failed', name);
      return reset;
    },

    async clearFailed(id) {
      const name = await findFailed(id);
      if (!name) {
        return false;
      }
      await remove('failed', name);
      return true;
    },

    async listAll() {
      const files: SpoolFile[] = [];
      for (const where of SPOOL_DIRS) {
        for (const name of await names(where)) {
          files.push({ dir: where, name });
        }
      }
      return files;
    },

    async counts() {
      const counts = { pending: 0, processing: 0, done: 0, failed: 0 };
      for (const where of SPOOL_DIRS) {
        counts[where] = (await names(where)).length;
      }
      return counts;
    },
  };
}

import { randomUUID } from 'node:crypto';
import type { ExtensionJobSnapshot, ExtensionJobStatus } from '@comp-pulse/shared-models';

interface JobRecord {
  readonly id: string;
  readonly kind: 'capture' | 'enter';
  status: ExtensionJobStatus;
  readonly createdAt: string;
  updatedAt: string;
  result: unknown;
  error: string | null;
}

/**
 * In-memory job registry for the extension's long-running work.
 *
 * The entry agent drives a browser and can take a minute, so its route returns a
 * job id immediately and the panel polls. Captures do not use this: they wait in the
 * capture queue and answer their own request with their own result.
 * Jobs are intentionally process-local: this is a single-user local tool, and losing
 * a pending job on restart is better than a job table that pretends the work is durable.
 */
export class JobRegistry {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly limit: number;

  constructor(limit = 100) {
    this.limit = limit;
  }

  start(kind: 'capture' | 'enter', run: () => Promise<unknown>): ExtensionJobSnapshot {
    const now = new Date().toISOString();
    const record: JobRecord = {
      id: randomUUID(),
      kind,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      result: null,
      error: null,
    };

    this.jobs.set(record.id, record);
    this.prune();

    setImmediate(() => {
      void this.execute(record, run);
    });

    return toSnapshot(record);
  }

  get(id: string): ExtensionJobSnapshot | null {
    const record = this.jobs.get(id);
    return record ? toSnapshot(record) : null;
  }

  private async execute(record: JobRecord, run: () => Promise<unknown>): Promise<void> {
    record.status = 'running';
    record.updatedAt = new Date().toISOString();
    try {
      record.result = await run();
      record.status = 'succeeded';
    } catch (error) {
      record.status = 'failed';
      record.error = error instanceof Error ? error.message : String(error);
    } finally {
      record.updatedAt = new Date().toISOString();
    }
  }

  private prune(): void {
    while (this.jobs.size > this.limit) {
      const oldest = this.jobs.keys().next();
      if (oldest.done) {
        return;
      }
      this.jobs.delete(oldest.value);
    }
  }
}

function toSnapshot(record: JobRecord): ExtensionJobSnapshot {
  return {
    id: record.id,
    kind: record.kind,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    result: record.result as ExtensionJobSnapshot['result'],
    error: record.error,
  };
}

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { draftOutboxKey } from '@comperflow/ingest-core';
import type { IngestCompetitionPayload } from '@comperflow/shared-models';
import type { SqlFunction } from '../src/db';
import { enrichDraftFromTerms } from '../src/capture';
import { createIngestApiServer } from '../src/ingest-api';
import { IngestClientError, createIngestClient, type IngestClient } from '../src/ingest-client';
import { createOutbox } from '../src/outbox';
import { BASE_BACKOFF_MS, DraftQueuedError, MAX_BACKOFF_MS, backoffMs, createOutboxSubmitter } from '../src/outbox-flusher';

const KEY = 'test-service-key';
const COMP_ID = '00000000-0000-4000-8000-0000000000dd';

const makeDraft = (url = 'https://example.com/win-a-car'): IngestCompetitionPayload =>
  ({
    source: 'extension',
    draft: {
      title: 'Win a car',
      url,
      description: 'desc',
      endDate: null,
      labels: ['other'],
      entryFrequency: null,
      prizeValue: null,
      prizeDescription: null,
      entryQuestions: [],
    },
    embedding: null,
  }) as unknown as IngestCompetitionPayload;

let dir: string;
let now = 1_000_000;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'outbox-spec-'));
  now = 1_000_000;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const files = async (): Promise<string[]> => (await readdir(dir)).sort();
const keyOf = (payload: IngestCompetitionPayload): string => draftOutboxKey(payload.draft);

function fakeClient(behaviour: () => Promise<unknown>) {
  const posted: IngestCompetitionPayload[] = [];
  const client: IngestClient = {
    postDraft: async (payload) => {
      posted.push(payload);
      return (await behaviour()) as never;
    },
    fillGaps: async () => ({ filled: [] }),
    reportCapture: async () => ({}),
    clearCapture: async () => ({}),
  };
  return { client, posted };
}

const inserted = { competitionId: COMP_ID, decision: 'inserted', tier: null, similarity: null, channelAppended: false, competition: null };

describe('outbox store', () => {
  it('keeps one entry per outbox key', async () => {
    const outbox = createOutbox({ dir, now: () => now });
    const payload = makeDraft();
    const key = keyOf(payload);
    await outbox.enqueue(key, payload);
    await outbox.enqueue(key, payload);
    assert.deepEqual(await files(), [`${key}.json`]);
    const other = makeDraft('https://example.com/other');
    await outbox.enqueue(keyOf(other), other);
    assert.equal((await outbox.counts()).pending, 2);
  });

  it('survives reopening the directory and honours nextAttemptAt', async () => {
    const payload = makeDraft();
    const key = keyOf(payload);
    const first = createOutbox({ dir, now: () => now });
    await first.enqueue(key, payload);
    await first.markRetry(key, 2, now + 10_000, 'down');
    const reopened = createOutbox({ dir, now: () => now });
    assert.deepEqual(await reopened.due(now), []);
    const due = await reopened.due(now + 10_000);
    assert.equal(due.length, 1);
    assert.equal(due[0].attempts, 2);
    assert.equal(due[0].lastError, 'down');
  });

  it('moves corrupt files and dead entries to .dead.json without crashing', async () => {
    const outbox = createOutbox({ dir, now: () => now });
    const bad = 'b'.repeat(64);
    await writeFile(join(dir, `${bad}.json`), '{not json');
    const payload = makeDraft();
    const key = keyOf(payload);
    await outbox.enqueue(key, payload);
    assert.equal((await outbox.due(now)).length, 1);
    await outbox.markDead(key, 'rejected');
    assert.deepEqual(await files(), [`${bad}.dead.json`, `${key}.dead.json`].sort());
    assert.deepEqual(await outbox.counts(), { pending: 0, dead: 2 });
  });
});

describe('backoff', () => {
  it('doubles from 5 s up to 5 min', () => {
    assert.equal(backoffMs(1), BASE_BACKOFF_MS);
    assert.equal(backoffMs(2), 10_000);
    assert.equal(backoffMs(3), 20_000);
    assert.equal(backoffMs(20), MAX_BACKOFF_MS);
  });
});

describe('outbox submitter', () => {
  it('delivers on the first try and leaves nothing behind', async () => {
    const { client, posted } = fakeClient(async () => inserted);
    const submitter = createOutboxSubmitter({ outbox: createOutbox({ dir }), client });
    const payload = makeDraft();
    assert.deepEqual(await submitter.submit(payload), inserted);
    assert.deepEqual(posted, [payload]);
    assert.deepEqual(await files(), []);
  });

  it('queues on a retryable failure, applies backoff, and dedupes the same draft', async () => {
    let fail = true;
    const { client, posted } = fakeClient(async () => {
      if (fail) {
        throw new IngestClientError(503, 'down', true);
      }
      return inserted;
    });
    const outbox = createOutbox({ dir, now: () => now });
    const submitter = createOutboxSubmitter({ outbox, client, now: () => now });
    const payload = makeDraft();
    await assert.rejects(submitter.submit(payload), DraftQueuedError);
    await assert.rejects(submitter.submit(payload), DraftQueuedError);
    assert.equal((await outbox.counts()).pending, 1);
    const [entry] = await outbox.due(now + MAX_BACKOFF_MS);
    assert.equal(entry.attempts, 1);
    assert.equal(entry.nextAttemptAt, now + BASE_BACKOFF_MS);
    // Not due yet: nothing is posted.
    posted.length = 0;
    assert.deepEqual(await submitter.flushOnce(), { delivered: 0, retried: 0, dead: 0 });
    assert.deepEqual(posted, []);
    fail = false;
    now += BASE_BACKOFF_MS;
    assert.deepEqual(await submitter.flushOnce(), { delivered: 1, retried: 0, dead: 0 });
    assert.deepEqual(await files(), []);
  });

  it('moves a permanent rejection to .dead.json and rethrows it', async () => {
    const { client } = fakeClient(async () => {
      throw new IngestClientError(422, 'bad draft', false);
    });
    const submitter = createOutboxSubmitter({ outbox: createOutbox({ dir }), client });
    const payload = makeDraft();
    await assert.rejects(submitter.submit(payload), IngestClientError);
    assert.deepEqual(await files(), [`${keyOf(payload)}.dead.json`]);
  });

  it('runs onDelivered with the draft after a flushed delivery, not after a direct one', async () => {
    let fail = true;
    const { client } = fakeClient(async () => {
      if (fail) {
        throw new IngestClientError(0, 'unreachable', true);
      }
      return { ...inserted, decision: 'merged' };
    });
    const delivered: string[] = [];
    const submitter = createOutboxSubmitter({
      outbox: createOutbox({ dir, now: () => now }),
      client,
      now: () => now,
      onDelivered: async (draft, response) => {
        delivered.push(`${draft.url} ${response.decision}`);
      },
    });
    const payload = makeDraft();
    await assert.rejects(submitter.submit(payload), DraftQueuedError);
    fail = false;
    now += BASE_BACKOFF_MS;
    await submitter.flushOnce();
    assert.deepEqual(delivered, [`${payload.draft.url} merged`]);
    await submitter.submit(makeDraft('https://example.com/direct'));
    assert.equal(delivered.length, 1);
  });
  it('reads the terms of a queued draft after the flush, as a direct capture does', async () => {
    let fail = true;
    const { client } = fakeClient(async () => {
      if (fail) {
        throw new IngestClientError(0, 'unreachable', true);
      }
      return { ...inserted, competition: { title: 'Win a car', promoter: 'Acme', termsUrl: 'https://acme.example/terms' } };
    });
    const read: unknown[] = [];
    const submitter = createOutboxSubmitter({
      outbox: createOutbox({ dir, now: () => now }),
      client,
      now: () => now,
      onDelivered: (draft, response) =>
        enrichDraftFromTerms(async (input) => (read.push(input), ['endDate']), draft, response, new Set()),
    });
    await assert.rejects(submitter.submit(makeDraft()), DraftQueuedError);
    assert.deepEqual(read, []);
    fail = false;
    now += BASE_BACKOFF_MS;
    await submitter.flushOnce();
    assert.deepEqual(read, [
      { competitionId: COMP_ID, termsUrl: 'https://acme.example/terms', title: 'Win a car', promoter: 'Acme' },
    ]);
  });
  it('logs and ignores an onDelivered failure', async () => {
    let fail = true;
    const { client } = fakeClient(async () => {
      if (fail) {
        throw new IngestClientError(0, 'unreachable', true);
      }
      return inserted;
    });
    const logged: string[] = [];
    const submitter = createOutboxSubmitter({
      outbox: createOutbox({ dir, now: () => now }),
      client,
      now: () => now,
      onDelivered: async () => {
        throw new Error('terms page down');
      },
      log: (message) => logged.push(message),
    });
    await assert.rejects(submitter.submit(makeDraft()), DraftQueuedError);
    fail = false;
    now += BASE_BACKOFF_MS;
    assert.deepEqual(await submitter.flushOnce(), { delivered: 1, retried: 0, dead: 0 });
    assert.match(logged.join('\n'), /terms page down/);
  });
  it('sends a legacy top-level forum from an old entry inside the payload', async () => {
    const { client, posted } = fakeClient(async () => inserted);
    const outbox = createOutbox({ dir, now: () => now });
    const payload = makeDraft();
    const key = keyOf(payload);
    const forum = { slug: 'f', name: 'Forum', threadUrl: 'https://forum.example/t/1' };
    await writeFile(
      join(dir, `${key}.json`),
      JSON.stringify({ key, payload, forum, createdAt: now, attempts: 1, nextAttemptAt: now, lastError: null }),
    );
    const submitter = createOutboxSubmitter({ outbox, client, now: () => now });
    assert.deepEqual(await submitter.flushOnce(), { delivered: 1, retried: 0, dead: 0 });
    assert.deepEqual(posted[0].forum, forum);
  });
  it('treats a lost response as success: the second delivery answers duplicate and the entry goes', async () => {
    let calls = 0;
    const { client } = fakeClient(async () => {
      calls += 1;
      if (calls === 1) {
        throw new IngestClientError(0, 'response lost', true);
      }
      return { ...inserted, decision: 'duplicate' };
    });
    const submitter = createOutboxSubmitter({ outbox: createOutbox({ dir, now: () => now }), client, now: () => now });
    await assert.rejects(submitter.submit(makeDraft()), DraftQueuedError);
    now += BASE_BACKOFF_MS;
    assert.deepEqual(await submitter.flushOnce(), { delivered: 1, retried: 0, dead: 0 });
    assert.deepEqual(await files(), []);
  });

  it('delivers to a real ingest-api that was down and comes back on the same port', async () => {
    const received: { fn: SqlFunction; payload: Record<string, unknown> }[] = [];
    const call = async <T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> => {
      received.push({ fn, payload });
      return (received.length === 1 ? inserted : { ...inserted, decision: 'duplicate' }) as T;
    };
    const build = (): Server => createIngestApiServer({ call, serviceKey: KEY, log: () => undefined });
    const listen = (server: Server, port: number) =>
      new Promise<number>((resolve) =>
        server.listen(port, '127.0.0.1', () => resolve((server.address() as { port: number }).port)),
      );
    const close = (server: Server) =>
      new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));

    let server = build();
    const port = await listen(server, 0);
    await close(server);

    const client = createIngestClient({ baseUrl: `http://127.0.0.1:${port}`, serviceKey: KEY });
    const submitter = createOutboxSubmitter({ outbox: createOutbox({ dir, now: () => now }), client, now: () => now });
    const payload = makeDraft();
    await assert.rejects(submitter.submit(payload), DraftQueuedError);
    assert.deepEqual(await files(), [`${keyOf(payload)}.json`]);
    assert.equal(received.length, 0);

    server = build();
    await listen(server, port);
    try {
      now += BASE_BACKOFF_MS;
      assert.deepEqual(await submitter.flushOnce(), { delivered: 1, retried: 0, dead: 0 });
      assert.equal(received.filter((entry) => entry.fn === 'api_ingest_competition').length, 1);
      assert.deepEqual(await files(), []);
      assert.deepEqual(await submitter.flushOnce(), { delivered: 0, retried: 0, dead: 0 });
      assert.equal(received.length, 1);
    } finally {
      await close(server);
    }
  });
});

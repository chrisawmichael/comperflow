import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { CaptureReportEvent, CaptureResult, CapturedListing } from '@comperflow/shared-models';
import { createSpool, type Spool, type SpoolPage, type SpoolRecord } from '../src/spool';
import {
  DEFAULT_LLM_CONCURRENCY,
  createCaptureReporter,
  createSpoolWorker,
  resolveDoneRetentionMs,
  resolveLlmConcurrency,
  resolveMaxAttempts,
  resolvePollMs,
  resolveRetryDelayMs,
} from '../src/spool-worker';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const NOW = 1_700_000_000_000;

const page = (url: string): SpoolPage => ({
  url,
  title: 'Forum thread',
  text: 'Thread text with a link',
  textTruncated: false,
  framesUnread: 0,
  capturedAt: '2026-01-01T00:00:00.000Z',
});

const listing = (over: Partial<CapturedListing> = {}): CapturedListing => ({
  competitionId: '00000000-0000-4000-8000-000000000001',
  title: 'Win a car',
  url: 'https://acme.example/win',
  decision: 'inserted',
  tier: null,
  similarity: null,
  channelAppended: false,
  status: 'pending',
  filled: [],
  termsRead: false,
  ...over,
});

const result = (over: Partial<CaptureResult> = {}): CaptureResult => ({
  pageType: 'competition',
  reason: 'entry page',
  forumSignals: [],
  forum: null,
  captured: [listing()],
  skipped: 0,
  errors: [],
  warnings: [],
  ...over,
});

let dir: string;
let clock: number;
let spool: Spool;
let events: CaptureReportEvent[];
const reporter = {
  report: async (event: CaptureReportEvent) => {
    events.push(event);
  },
  clear: async () => true,
};
const list = async (where: string): Promise<string[]> => (await readdir(join(dir, where))).sort();
const make = (processPage: (page: SpoolPage) => Promise<CaptureResult>, over: Record<string, unknown> = {}) =>
  createSpoolWorker({
    spool,
    reporter,
    process: processPage,
    concurrency: 1,
    maxAttempts: 3,
    retryDelayMs: 1000,
    doneRetentionMs: 7 * 86_400_000,
    pollMs: 1_000_000,
    now: () => clock,
    ...over,
  });
const drain = async (worker: ReturnType<typeof make>): Promise<void> => {
  await worker.tick();
  await worker.idle();
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'spool-worker-spec-'));
  clock = NOW;
  events = [];
  spool = createSpool({ dir, now: () => clock });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('env resolvers', () => {
  it('runs one capture at a time when LLM_CONCURRENCY says nothing usable', () => {
    assert.equal(DEFAULT_LLM_CONCURRENCY, 1);
    assert.equal(resolveLlmConcurrency(undefined), 1);
    assert.equal(resolveLlmConcurrency('4'), 4);
    for (const raw of ['', '   ', '0', '-2', 'abc', 'two']) {
      assert.equal(resolveLlmConcurrency(raw), 1, `"${raw}"`);
    }
    assert.equal(resolveLlmConcurrency('1000'), 32);
  });

  it('has the documented defaults for the spool settings', () => {
    assert.equal(resolveMaxAttempts(undefined), 3);
    assert.equal(resolveRetryDelayMs(undefined), 60_000);
    assert.equal(resolveDoneRetentionMs(undefined), 7 * 86_400_000);
    assert.equal(resolvePollMs(undefined), 2_000);
    assert.equal(resolveMaxAttempts('5'), 5);
    assert.equal(resolveDoneRetentionMs('2'), 2 * 86_400_000);
    assert.equal(resolvePollMs('nope'), 2_000);
  });
});

describe('spool worker', () => {
  it('moves a successful capture to done/ and reports both URLs and every listing', async () => {
    await spool.submit(page('https://forum.example/thread/1'));
    const worker = make(async () =>
      result({
        captured: [listing(), listing({ title: 'Second', url: 'https://other.example/two', decision: 'merged' })],
        errors: ['one bad listing'],
        warnings: ['cut'],
      }),
    );
    await drain(worker);
    assert.deepEqual(await list('pending'), []);
    assert.equal((await list('done')).length, 1);
    assert.deepEqual(events.map((event) => event.status), ['processing', 'done']);
    const done = events[1];
    assert.equal(done.pageUrl, 'https://forum.example/thread/1');
    assert.equal(done.entryUrl, 'https://acme.example/win');
    assert.deepEqual(done.competitions.map((item) => item.url), ['https://acme.example/win', 'https://other.example/two']);
    assert.deepEqual(done.warnings, ['cut', 'Not saved: one bad listing']);
    assert.equal(done.pageText, undefined);
    const stored = JSON.parse(await readFile(join(dir, 'done', (await list('done'))[0]), 'utf8')) as SpoolRecord;
    assert.equal(stored.competitions.length, 2);
  });
  it('keeps how the model classified the page, in the done file and the report', async () => {
    await spool.submit(page('https://forum.example/thread/2'));
    await drain(
      make(async () => result({ pageType: 'forum', reason: 'A thread about one competition.', forumSignals: ['Posts: 23,446'] })),
    );
    const done = events.at(-1);
    assert.equal(done?.pageType, 'forum');
    assert.equal(done?.pageReason, 'A thread about one competition.');
    assert.deepEqual(done?.pageSignals, ['Posts: 23,446']);
    assert.equal(events[0].pageType, null);
    const stored = JSON.parse(await readFile(join(dir, 'done', (await list('done'))[0]), 'utf8')) as SpoolRecord;
    assert.equal(stored.pageType, 'forum');
  });

  it('treats a queued decision and a non-competition page as successes', async () => {
    await spool.submit(page('https://a.example/1'));
    await spool.submit(page('https://a.example/2'));
    const replies = [
      result({ captured: [listing({ decision: 'queued', competitionId: null })] }),
      result({ pageType: 'other', captured: [] }),
    ];
    const worker = make(async () => replies.shift() as CaptureResult);
    await drain(worker);
    await drain(worker);
    assert.equal((await list('done')).length, 2);
    assert.deepEqual(await list('failed'), []);
  });

  it('retries a throw with attempts + 1 under a delayed name, then fails with the page text', async () => {
    await spool.submit(page('https://a.example/x'));
    let calls = 0;
    const worker = make(async () => {
      calls += 1;
      throw new Error('model down');
    });
    await drain(worker);
    const [retryName] = await list('pending');
    assert.equal(retryName.slice(0, 13), String(NOW + 1000));
    assert.equal(events.at(-1)?.status, 'pending');
    assert.equal(events.at(-1)?.attempts, 1);
    assert.equal(events.at(-1)?.error, 'model down');
    await drain(worker);
    assert.equal(calls, 1, 'not eligible yet');
    clock = NOW + 1000;
    await drain(worker);
    assert.equal((await list('pending'))[0].slice(0, 13), String(NOW + 1000 + 2000));
    clock = NOW + 10_000;
    await drain(worker);
    assert.equal(calls, 3);
    assert.deepEqual(await list('pending'), []);
    const failed = events.at(-1);
    assert.equal(failed?.status, 'failed');
    assert.equal(failed?.attempts, 3);
    assert.equal(failed?.pageText, 'Thread text with a link');
    assert.equal(failed?.pageUrl, 'https://a.example/x');
    assert.equal(failed?.entryUrl, null);
    const stored = JSON.parse(await readFile(join(dir, 'failed', (await list('failed'))[0]), 'utf8')) as SpoolRecord;
    assert.equal(stored.page.text, 'Thread text with a link');
  });

  it('counts a result with only errors as a failure', async () => {
    await spool.submit(page('https://a.example/x'));
    const worker = make(async () => result({ captured: [], errors: ['bad draft'] }), { maxAttempts: 1 });
    await drain(worker);
    assert.equal((await list('failed')).length, 1);
    assert.equal(events.at(-1)?.error, 'bad draft');
  });

  it('honours the concurrency limit', async () => {
    for (const n of [1, 2, 3, 4]) {
      await spool.submit(page(`https://a.example/${n}`));
    }
    let running = 0;
    let peak = 0;
    const worker = make(
      async () => {
        running += 1;
        peak = Math.max(peak, running);
        await sleep(10);
        running -= 1;
        return result();
      },
      { concurrency: 2 },
    );
    while ((await list('done')).length < 4) {
      await worker.tick();
      await sleep(5);
    }
    await worker.idle();
    assert.equal(peak, 2);
  });

  it('on start returns processing files to pending, re-reports every file and sweeps old done files', async () => {
    const stuck = await spool.submit(page('https://a.example/stuck'));
    const [name] = await spool.listPending(clock);
    await spool.claim(name);
    const finished = await spool.submit(page('https://a.example/finished'));
    const [finishedName] = await spool.listPending(clock);
    await spool.claim(finishedName);
    await spool.complete(finishedName, {
      id: finished.id,
      page: page('https://a.example/finished'),
      status: 'done',
      attempts: 0,
      error: null,
      competitions: [{ competitionId: null, title: 't', url: 'https://e.example/', decision: 'inserted' }],
      warnings: [],
    });
    const worker = make(async () => result());
    await worker.start();
    worker.stop();
    assert.deepEqual(await list('processing'), []);
    assert.equal((await list('pending')).length, 1);
    const byId = new Map(events.map((event) => [event.id, event]));
    assert.equal(byId.get(stuck.id)?.status, 'pending');
    assert.equal(byId.get(finished.id)?.status, 'done');
    assert.equal(byId.get(finished.id)?.entryUrl, 'https://e.example/');
  });

  it('does not write anything on an idle tick', async () => {
    await spool.counts();
    const before = await Promise.all(
      ['pending', 'processing', 'done', 'failed'].map(async (where) => [where, (await stat(join(dir, where))).mtimeMs, await list(where)]),
    );
    const worker = make(async () => result());
    await drain(worker);
    await drain(worker);
    const after = await Promise.all(
      ['pending', 'processing', 'done', 'failed'].map(async (where) => [where, (await stat(join(dir, where))).mtimeMs, await list(where)]),
    );
    assert.deepEqual(after, before);
    assert.deepEqual(events, []);
  });

  it('keeps working when the reporter fails', async () => {
    await spool.submit(page('https://a.example/x'));
    const failing = createCaptureReporter(
      {
        reportCapture: async () => {
          throw new Error('ingest down');
        },
        clearCapture: async () => undefined,
      },
      { sleep: async () => undefined },
    );
    const worker = make(async () => result(), { reporter: failing });
    await drain(worker);
    assert.equal((await list('done')).length, 1);
  });
});

describe('capture reporter', () => {
  it('tries three times with backoff and then gives up quietly', async () => {
    const waits: number[] = [];
    let calls = 0;
    const logs: string[] = [];
    const quiet = createCaptureReporter(
      {
        reportCapture: async () => {
          calls += 1;
          throw new Error('down');
        },
        clearCapture: async () => undefined,
      },
      { sleep: async (ms) => void waits.push(ms), log: (line) => logs.push(line) },
    );
    await quiet.report({ id: 'x', status: 'pending' } as CaptureReportEvent);
    assert.equal(calls, 3);
    assert.deepEqual(waits, [500, 1000]);
    assert.equal(logs.length, 1);
  });
});

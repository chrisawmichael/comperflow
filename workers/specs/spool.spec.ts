import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createSpool, spoolName, urlHash, type Spool, type SpoolPage, type SpoolRecord } from '../src/spool';

const page = (url: string, text = 'Win a car'): SpoolPage => ({
  url,
  title: 'Win',
  text,
  textTruncated: false,
  framesUnread: 0,
  capturedAt: '2026-01-01T00:00:00.000Z',
});

let dir: string;
let clock: number;
let spool: Spool;
const NOW = 1_700_000_000_000;
const list = async (where: string): Promise<string[]> => (await readdir(join(dir, where))).sort();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'spool-spec-'));
  clock = NOW;
  spool = createSpool({ dir, now: () => clock });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const record = (id: string, url: string, over: Partial<SpoolRecord> = {}): SpoolRecord => ({
  id,
  page: page(url),
  status: 'processing',
  attempts: 0,
  error: null,
  competitions: [],
  warnings: [],
  ...over,
});

describe('spool submit', () => {
  it('writes one complete file into pending/ and leaves no temp file', async () => {
    const { id, superseded } = await spool.submit(page('https://a.example/x', 'A'.repeat(50_000)));
    assert.deepEqual(superseded, []);
    const files = await list('pending');
    assert.equal(files.length, 1);
    assert.equal(files[0], spoolName(NOW, urlHash('https://a.example/x'), id));
    const stored = JSON.parse(await readFile(join(dir, 'pending', files[0]), 'utf8')) as SpoolRecord;
    assert.equal(stored.id, id);
    assert.equal(stored.page.text.length, 50_000);
    assert.equal(stored.status, 'pending');
    assert.equal(stored.attempts, 0);
    for (const where of ['processing', 'done', 'failed']) {
      assert.deepEqual(await list(where), []);
    }
  });

  it('lists pending files oldest first and hides ones not yet eligible', async () => {
    const first = await spool.submit(page('https://a.example/1'));
    clock += 5;
    const second = await spool.submit(page('https://a.example/2'));
    clock += 5;
    const third = await spool.submit(page('https://a.example/3'));
    const ids = (names: string[]) => names.map((name) => name.split('.')[2]);
    assert.deepEqual(ids(await spool.listPending(clock)), [first.id, second.id, third.id]);
    assert.deepEqual(ids(await spool.listPending(NOW + 5)), [first.id, second.id]);
    assert.deepEqual(await spool.listPending(NOW - 1), []);
  });

  it('keeps only the newest capture of a page among pending files', async () => {
    const old = await spool.submit(page('https://a.example/x?utm_source=a'));
    clock += 1;
    const other = await spool.submit(page('https://a.example/other'));
    clock += 1;
    const fresh = await spool.submit(page('https://a.example/x?utm_source=b', 'newer text'));
    assert.deepEqual(fresh.superseded, [old.id]);
    const ids = (await list('pending')).map((name) => name.split('.')[2]).sort();
    assert.deepEqual(ids, [other.id, fresh.id].sort());
  });

  it('leaves exactly one pending file when the same page is submitted concurrently', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => spool.submit(page('https://a.example/x'))));
    const files = await list('pending');
    assert.equal(files.length, 1);
    const survivor = files[0].split('.')[2];
    assert.ok(results.some((result) => result.id === survivor));
  });
  it('does not touch a copy that is already being processed', async () => {
    const first = await spool.submit(page('https://a.example/x'));
    const [name] = await spool.listPending(clock);
    assert.equal(await spool.claim(name), name);
    clock += 1;
    const second = await spool.submit(page('https://a.example/x'));
    assert.deepEqual(second.superseded, []);
    assert.equal((await list('processing')).length, 1);
    assert.equal((await list('pending')).length, 1);
    assert.notEqual(first.id, second.id);
  });
});

describe('spool claim', () => {
  it('lets exactly one of two concurrent claims win', async () => {
    await spool.submit(page('https://a.example/x'));
    const [name] = await spool.listPending(clock);
    const results = await Promise.all([spool.claim(name), spool.claim(name)]);
    assert.equal(results.filter((value) => value !== null).length, 1);
    assert.deepEqual(await list('pending'), []);
    assert.deepEqual(await list('processing'), [name]);
  });
});

describe('spool state changes', () => {
  async function claimed(url = 'https://a.example/x'): Promise<{ name: string; id: string }> {
    const { id } = await spool.submit(page(url));
    const [name] = await spool.listPending(clock);
    await spool.claim(name);
    return { name, id };
  }

  it('moves a finished capture to done/ with its outcome', async () => {
    const { name, id } = await claimed();
    await spool.complete(name, record(id, 'https://a.example/x', { status: 'done', competitions: [{ competitionId: null, title: 't', url: 'https://e.example/', decision: 'inserted' }] }));
    assert.deepEqual(await list('processing'), []);
    const stored = JSON.parse(await readFile(join(dir, 'done', name), 'utf8')) as SpoolRecord;
    assert.equal(stored.competitions[0].url, 'https://e.example/');
  });

  it('writes the retry copy under a delayed name before removing the processing file', async () => {
    const { name, id } = await claimed();
    const next = await spool.retry(name, record(id, 'https://a.example/x', { status: 'pending', attempts: 1, error: 'boom' }), NOW + 60_000);
    assert.equal(next.slice(0, 13), String(NOW + 60_000));
    assert.deepEqual(await list('processing'), []);
    assert.deepEqual(await spool.listPending(NOW + 59_999), []);
    assert.deepEqual(await spool.listPending(NOW + 60_000), [next]);
    assert.equal(next.split('.')[1], name.split('.')[1]);
  });

  it('keeps the page text in the failed file', async () => {
    const { name, id } = await claimed();
    await spool.fail(name, record(id, 'https://a.example/x', { status: 'failed', attempts: 3, error: 'boom' }));
    const stored = JSON.parse(await readFile(join(dir, 'failed', name), 'utf8')) as SpoolRecord;
    assert.equal(stored.page.text, 'Win a car');
    assert.equal(stored.error, 'boom');
    assert.deepEqual(await list('processing'), []);
  });

  it('retryFailed moves a failed file to pending with attempts reset; clearFailed deletes it', async () => {
    const one = await claimed('https://a.example/1');
    await spool.fail(one.name, record(one.id, 'https://a.example/1', { status: 'failed', attempts: 3, error: 'boom' }));
    const two = await claimed('https://a.example/2');
    await spool.fail(two.name, record(two.id, 'https://a.example/2', { status: 'failed', attempts: 3, error: 'boom' }));
    const retried = await spool.retryFailed(one.id);
    assert.equal(retried?.attempts, 0);
    assert.equal(retried?.status, 'pending');
    assert.equal((await spool.listPending(clock + 1)).length, 1);
    assert.equal(await spool.retryFailed(one.id), null);
    assert.equal(await spool.clearFailed(two.id), true);
    assert.equal(await spool.clearFailed(two.id), false);
    assert.deepEqual(await list('failed'), []);
  });
});

describe('spool recover and sweep', () => {
  it('moves processing files back to pending and drops the mid-retry duplicate', async () => {
    const stuck = await spool.submit(page('https://a.example/stuck'));
    const midRetry = await spool.submit(page('https://a.example/retry'));
    for (const name of await spool.listPending(clock)) {
      await spool.claim(name);
    }
    // Crash mid-retry: the new copy was written, the processing copy not yet removed.
    const retryName = (await list('processing')).find((name) => name.includes(midRetry.id)) as string;
    await spool.retry(retryName, record(midRetry.id, 'https://a.example/retry', { status: 'pending', attempts: 1 }), NOW + 1000);
    await writeFile(join(dir, 'processing', retryName), JSON.stringify(record(midRetry.id, 'https://a.example/retry')));
    await spool.recover();
    assert.deepEqual(await list('processing'), []);
    const ids = (await list('pending')).map((name) => name.split('.')[2]).sort();
    assert.deepEqual(ids, [stuck.id, midRetry.id].sort());
  });

  it('drops a processing file whose outcome is already in failed/', async () => {
    const sub = await spool.submit(page('https://a.example/f'));
    const [name] = await spool.listPending(NOW);
    await spool.claim(name);
    await writeFile(join(dir, 'failed', name), JSON.stringify(record(sub.id, 'https://a.example/f', { status: 'failed' })));
    await spool.recover();
    assert.deepEqual(await list('processing'), []);
    assert.deepEqual(await list('pending'), []);
    assert.equal((await list('failed')).length, 1);
  });
  it('removes stale temp files only', async () => {
    await spool.submit(page('https://a.example/x'));
    const old = join(dir, 'pending', 'x.json.1.old.tmp');
    const recent = join(dir, 'pending', 'y.json.1.new.tmp');
    await writeFile(old, '{');
    await writeFile(recent, '{');
    const longAgo = new Date(NOW - 2 * 3_600_000);
    await utimes(old, longAgo, longAgo);
    clock = NOW;
    await spool.recover();
    const left = await list('pending');
    assert.equal(left.includes('x.json.1.old.tmp'), false);
    assert.equal(left.includes('y.json.1.new.tmp'), true);
  });

  it('deletes only old done/ files and never sweeps failed/', async () => {
    await mkdirAll();
    const oldDone = join(dir, 'done', spoolName(1, 'h', 'old'));
    const newDone = join(dir, 'done', spoolName(2, 'h', 'new'));
    const failed = join(dir, 'failed', spoolName(1, 'h', 'bad'));
    for (const file of [oldDone, newDone, failed]) {
      await writeFile(file, '{}');
    }
    const weekAgo = new Date(Date.now() - 8 * 86_400_000);
    await utimes(oldDone, weekAgo, weekAgo);
    await utimes(failed, weekAgo, weekAgo);
    clock = Date.now();
    assert.equal(await spool.sweepDone(7 * 86_400_000), 1);
    assert.equal((await list('done')).length, 1);
    assert.equal((await list('failed')).length, 1);
  });

  async function mkdirAll(): Promise<void> {
    await spool.counts();
  }
});

describe('spool read', () => {
  it('quarantines an unparseable file into failed/ with an error record', async () => {
    await spool.counts();
    const name = spoolName(NOW, urlHash('x'), '00000000-0000-4000-8000-000000000001');
    await writeFile(join(dir, 'pending', name), '{"id": ');
    assert.equal(await spool.read('pending', name), null);
    assert.deepEqual(await list('pending'), []);
    const failed = await list('failed');
    assert.equal(failed.length, 2);
    const json = failed.find((file) => file.endsWith('.json')) as string;
    const stored = JSON.parse(await readFile(join(dir, 'failed', json), 'utf8')) as SpoolRecord;
    assert.equal(stored.status, 'failed');
    assert.match(stored.error ?? '', /Unreadable spool file/);
    assert.equal(stored.id, '00000000-0000-4000-8000-000000000001');
    assert.ok(failed.some((file) => file.endsWith('.corrupt')));
  });
  it('hands the quarantine record, with a non-empty page URL, to onQuarantine', async () => {
    const seen: SpoolRecord[] = [];
    const watched = createSpool({ dir, now: () => clock, onQuarantine: (item) => seen.push(item) });
    await watched.counts();
    const name = spoolName(NOW, urlHash('y'), '00000000-0000-4000-8000-000000000002');
    await writeFile(join(dir, 'pending', name), 'nope');
    assert.equal(await watched.read('pending', name), null);
    assert.equal(seen.length, 1);
    assert.notEqual(seen[0].page.url, '');
    assert.equal(seen[0].status, 'failed');
  });

  it('does not rewrite files on a plain listing', async () => {
    await spool.submit(page('https://a.example/x'));
    const [name] = await spool.listPending(clock);
    const before = (await stat(join(dir, 'pending', name))).mtimeMs;
    await spool.listPending(clock + 10_000);
    await spool.listAll();
    assert.equal((await stat(join(dir, 'pending', name))).mtimeMs, before);
  });
});

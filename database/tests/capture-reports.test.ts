/**
 * Integration tests for capture_reports (migrations 20250101002500 to 20250101002800).
 * Run with `npm run test:db` after `npm run db:apply`.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { Client } from 'pg';
import type { CapturePageResponse, ReviewCapturesResponse } from '../../libs/shared-models';

const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/comperflow_test';
const MARK = 'https://captest.example.com/';

let db: Client;

async function call<T>(fn: string, payload: Record<string, unknown> = {}): Promise<T> {
  const result = await db.query<{ result: T }>(`SELECT ${fn}($1::jsonb) AS result`, [JSON.stringify(payload)]);
  return result.rows[0].result;
}

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: randomUUID(),
    pageUrl: `${MARK}thread/${randomUUID()}`,
    pageTitle: 'A forum thread',
    entryUrl: `${MARK}win`,
    capturedAt: '2025-01-01T10:00:00.000Z',
    status: 'pending',
    attempts: 0,
    error: null,
    competitions: [],
    warnings: [],
    updatedAt: '2025-01-01T10:00:00.000Z',
    ...overrides,
  };
}

const list = (payload: Record<string, unknown> = {}) =>
  call<ReviewCapturesResponse>('api_review_captures', payload);

before(async () => {
  db = new Client({ connectionString: TEST_DATABASE_URL });
  await db.connect();
});
beforeEach(async () => {
  await db.query('DELETE FROM capture_reports');
});
after(async () => {
  await db.query('DELETE FROM capture_reports');
  await db.end();
});

describe('capture_reports', () => {
  it('has the two URL columns, the title and the page text', async () => {
    const result = await db.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'capture_reports'",
    );
    const columns = result.rows.map((row) => row.column_name);
    for (const column of ['page_url', 'page_title', 'entry_url', 'competitions', 'page_text']) {
      assert.ok(columns.includes(column), column);
    }
  });

  it('keeps the page type and reason, and stores an unknown page type as null', async () => {
    const e = event({
      status: 'done',
      pageType: 'forum',
      pageReason: 'A thread about one competition.',
      pageSignals: ['Posts: 23,446', 'Quote link'],
    });
    await call('api_report_capture', e);
    let { items } = await list();
    assert.equal(items[0].pageType, 'forum');
    assert.equal(items[0].pageReason, 'A thread about one competition.');
    assert.deepEqual(items[0].pageSignals, ['Posts: 23,446', 'Quote link']);
    await call('api_report_capture', { ...e, pageType: 'blog', updatedAt: '2025-01-01T10:01:00.000Z' });
    ({ items } = await list());
    assert.equal(items[0].pageType, null);
  });

  it('lists every capture page that produced a listing, newest first, and nothing for another listing', async () => {
    const listing = randomUUID();
    const ref = (id: string | null) => [{ competitionId: id, title: 'Win', url: `${MARK}win`, decision: 'inserted' }];
    const older = event({ status: 'done', competitions: ref(listing), capturedAt: '2025-01-01T09:00:00.000Z' });
    const newer = event({ status: 'done', competitions: ref(listing), pageType: 'forum', capturedAt: '2025-01-02T09:00:00.000Z' });
    await call('api_report_capture', older);
    await call('api_report_capture', newer);
    await call('api_report_capture', event({ status: 'done', competitions: ref(randomUUID()) }));
    await call('api_report_capture', event({ status: 'done', competitions: ref(null) }));
    const { items } = await call<{ items: { id: string; pageUrl: string; pageType: string | null }[] }>(
      'api_competition_captures',
      { competitionId: listing },
    );
    assert.deepEqual(items.map((item) => item.id), [newer['id'], older['id']]);
    assert.equal(items[0].pageUrl, newer['pageUrl']);
    assert.equal(items[0].pageType, 'forum');
    const none = await call<{ items: unknown[] }>('api_competition_captures', { competitionId: randomUUID() });
    assert.deepEqual(none.items, []);
  });

  it('keeps a reason of up to 1000 characters and treats non-array signals as none', async () => {
    const e = event({ status: 'done', pageReason: 'x'.repeat(1200), pageSignals: 'not a list' });
    await call('api_report_capture', e);
    const { items } = await list();
    assert.equal(items[0].pageReason?.length, 1000);
    assert.deepEqual(items[0].pageSignals, []);
  });
  it('inserts a capture with both URLs and its listings', async () => {
    const e = event({
      competitions: [{ competitionId: null, title: 'Win', url: `${MARK}win`, decision: 'queued' }],
    });
    await call('api_report_capture', e);
    const { items } = await list();
    assert.equal(items.length, 1);
    assert.equal(items[0].pageUrl, e['pageUrl']);
    assert.equal(items[0].entryUrl, `${MARK}win`);
    assert.notEqual(items[0].pageUrl, items[0].entryUrl);
    assert.equal(items[0].pageTitle, 'A forum thread');
    assert.equal(items[0].status, 'pending');
    assert.equal(items[0].competitions[0].url, `${MARK}win`);
    assert.equal(items[0].hasPageText, false);
  });

  it('upserts to failed and keeps the page text', async () => {
    const e = event();
    await call('api_report_capture', e);
    await call('api_report_capture', {
      ...e,
      status: 'failed',
      attempts: 3,
      error: 'model refused',
      pageText: 'The page text',
      updatedAt: '2025-01-01T10:05:00.000Z',
    });
    const { items, total } = await list();
    assert.equal(total, 1);
    assert.equal(items[0].status, 'failed');
    assert.equal(items[0].attempts, 3);
    assert.equal(items[0].error, 'model refused');
    assert.equal(items[0].hasPageText, true);
    assert.ok(!('pageText' in items[0]));
  });

  it('ignores a stale update', async () => {
    const e = event();
    await call('api_report_capture', { ...e, status: 'failed', pageText: 't', updatedAt: '2025-01-01T10:05:00.000Z' });
    const result = await call<{ applied: boolean }>('api_report_capture', {
      ...e,
      status: 'processing',
      updatedAt: '2025-01-01T10:01:00.000Z',
    });
    assert.equal(result.applied, false);
    assert.equal((await list()).items[0].status, 'failed');
  });

  it('keeps page_text through a retry and clears it when done', async () => {
    const e = event();
    await call('api_report_capture', { ...e, status: 'failed', pageText: 'keep me', updatedAt: '2025-01-01T10:05:00.000Z' });
    await call('api_report_capture', { ...e, status: 'pending', updatedAt: '2025-01-01T10:06:00.000Z' });
    const page = await call<CapturePageResponse>('api_get_capture_page', { id: e['id'] });
    assert.equal(page.pageText, 'keep me');
    await call('api_report_capture', { ...e, status: 'done', pageText: 'ignored', updatedAt: '2025-01-01T10:07:00.000Z' });
    assert.equal((await call<CapturePageResponse>('api_get_capture_page', { id: e['id'] })).pageText, null);
    assert.equal((await list()).items[0].hasPageText, false);
  });

  it('returns the page text, both URLs-relevant fields and null for an unknown id', async () => {
    const e = event({ status: 'failed', pageText: 'Full page text' });
    await call('api_report_capture', e);
    const page = await call<CapturePageResponse>('api_get_capture_page', { id: e['id'] });
    assert.deepEqual(page, { id: e['id'], pageUrl: e['pageUrl'], pageTitle: 'A forum thread', pageText: 'Full page text' });
    assert.equal(await call('api_get_capture_page', { id: randomUUID() }), null);
  });

  it('accepts a null entry_url', async () => {
    await call('api_report_capture', event({ entryUrl: null, status: 'failed' }));
    const { items } = await list();
    assert.equal(items[0].entryUrl, null);
    assert.ok(items[0].pageUrl.startsWith(MARK));
  });

  it('clears a capture and accepts an unknown id', async () => {
    const e = event();
    await call('api_report_capture', e);
    await call('api_clear_capture', { id: e['id'] });
    assert.equal((await list()).total, 0);
    await call('api_clear_capture', { id: e['id'] });
  });

  it('rejects an unknown status, a missing id and a missing pageUrl', async () => {
    await assert.rejects(call('api_report_capture', event({ status: 'weird' })), /Unknown capture status/);
    await assert.rejects(call('api_report_capture', event({ id: null })), /id is required/);
    await assert.rejects(call('api_report_capture', event({ pageUrl: '' })), /pageUrl is required/);
  });

  it('filters, counts over the whole table and paginates newest first', async () => {
    const stamp = (minute: number) => `2025-01-01T10:0${minute}:00.000Z`;
    const statuses = ['pending', 'processing', 'done', 'failed', 'failed'] as const;
    const ids: string[] = [];
    for (const [index, status] of statuses.entries()) {
      const e = event({ status, capturedAt: stamp(index), updatedAt: stamp(index) });
      ids.push(e['id'] as string);
      await call('api_report_capture', e);
    }
    const failed = await list({ status: 'failed' });
    assert.equal(failed.total, 2);
    assert.deepEqual(failed.items.map((item) => item.id), [ids[4], ids[3]]);
    assert.deepEqual(failed.counts, { pending: 1, processing: 1, done: 1, failed: 2 });
    const all = await list({ status: 'all', limit: 2, offset: 1 });
    assert.equal(all.total, 5);
    assert.deepEqual(all.items.map((item) => item.id), [ids[3], ids[2]]);
    assert.deepEqual(all.counts, { pending: 1, processing: 1, done: 1, failed: 2 });
  });
});

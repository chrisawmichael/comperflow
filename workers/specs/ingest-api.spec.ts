import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { AuthError } from '../src/auth';
import { INGEST_FUNCTIONS, type SqlFunction } from '../src/db';
import { createIngestApiServer } from '../src/ingest-api';

interface Captured {
  fn: SqlFunction;
  payload: Record<string, unknown>;
}

const USER_ID = '00000000-0000-4000-8000-0000000000aa';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000bb';
const COMP_ID = '00000000-0000-4000-8000-0000000000dd';
const KEY = 'test-service-key';

let server: Server;
let baseUrl: string;
let unconfigured: Server;
let unconfiguredUrl: string;
let captured: Captured[] = [];
let now = 1_000;

async function fakeCall<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
  assert.ok((INGEST_FUNCTIONS as readonly string[]).includes(fn), `ingest-api called non-ingest function ${fn}`);
  if (fn === 'api_auth_identity') {
    const id = payload['userId'];
    return { id, email: id === ADMIN_ID ? 'admin@gmail.com' : 'user@example.com', emailVerified: true } as T;
  }
  captured.push({ fn, payload });
  return { fn, payload } as T;
}

const TOKENS: Record<string, { userId: string; email: string }> = {
  'user-token': { userId: USER_ID, email: 'user@example.com' },
  'admin-token': { userId: ADMIN_ID, email: 'admin@gmail.com' },
};
const fakeVerifier = {
  async verify(token: string) {
    const user = TOKENS[token];
    if (!user) {
      throw new AuthError('unauthorized', 'invalid token');
    }
    return user;
  },
};
const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });
const json = (token?: string): Record<string, string> => ({
  'content-type': 'application/json',
  ...(token ? bearer(token) : {}),
});

const draft = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  title: 'Win a car',
  url: 'https://example.com/win-a-car',
  description: 'desc',
  endDate: null,
  labels: ['other'],
  entryFrequency: null,
  prizeValue: null,
  prizeDescription: null,
  entryQuestions: [],
  ...overrides,
});
const vector = (length: number): number[] => Array.from({ length }, (_, index) => index / 1000);
const ingest = (body: Record<string, unknown>, headers: Record<string, string> = { 'x-service-key': KEY }) =>
  fetch(`${baseUrl}/api/ingest/drafts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

async function listen(instance: Server): Promise<string> {
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
  const address = instance.address();
  if (!address || typeof address === 'string') {
    throw new Error('test server did not expose a port');
  }
  return `http://127.0.0.1:${address.port}`;
}
const close = (instance: Server) =>
  new Promise<void>((resolve, reject) => instance.close((error) => (error ? reject(error) : resolve())));

before(async () => {
  const common = {
    call: fakeCall,
    auth: { verifier: fakeVerifier, adminEmails: ['admin@gmail.com'] },
    allowedOrigins: ['http://localhost:4200'],
    log: () => undefined,
  };
  server = createIngestApiServer({
    ...common,
    serviceKey: KEY,
    accountRateLimit: { limit: 2, windowMs: 60_000, now: () => now },
  });
  unconfigured = createIngestApiServer(common);
  baseUrl = await listen(server);
  unconfiguredUrl = await listen(unconfigured);
});

after(async () => {
  await close(server);
  await close(unconfigured);
});

describe('ingest-api service key', () => {
  it('answers 503 service_key_unconfigured when no key is set', async () => {
    const response = await fetch(`${unconfiguredUrl}/api/ingest/drafts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-service-key': KEY },
      body: JSON.stringify({ source: 'extension', draft: draft() }),
    });
    assert.equal(response.status, 503);
    assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'service_key_unconfigured');
  });

  it('answers 401 for a missing or wrong key and 200 for the right one', async () => {
    captured = [];
    const body = { source: 'extension', draft: draft() };
    assert.equal((await ingest(body, {})).status, 401);
    assert.equal((await ingest(body, { 'x-service-key': 'wrong-key-of-diff' })).status, 401);
    assert.equal((await ingest(body, { 'x-service-key': 'x' })).status, 401);
    assert.equal(captured.length, 0);
    assert.equal((await ingest(body)).status, 200);
    assert.equal(captured.length, 1);
  });

  it('requires the key on gaps too', async () => {
    const response = await fetch(`${baseUrl}/api/ingest/gaps`, { method: 'POST', headers: json(), body: '{}' });
    assert.equal(response.status, 401);
    captured = [];
    const headers = { ...json(), 'x-service-key': KEY };
    const gaps = await fetch(`${baseUrl}/api/ingest/gaps`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ competitionId: COMP_ID, draft: { eligibility: 'UK' } }),
    });
    assert.equal(gaps.status, 200);
    assert.equal(captured[0].fn, 'api_fill_competition_gaps');
  });
});

describe('ingest-api draft handling', () => {
  it('has no forum-source route and ignores an Idempotency-Key header', async () => {
    const gone = await fetch(`${baseUrl}/api/ingest/forum-source`, {
      method: 'POST',
      headers: { ...json(), 'x-service-key': KEY },
      body: '{}',
    });
    assert.equal(gone.status, 404);
    captured = [];
    const response = await ingest(
      { source: 'extension', draft: draft() },
      { 'x-service-key': KEY, 'idempotency-key': 'not-a-hash' },
    );
    assert.equal(response.status, 200);
    assert.equal(captured.length, 1);
  });
  it('forwards a valid forum link to api_ingest_competition and rejects a malformed one', async () => {
    captured = [];
    const forum = { slug: 'a', name: 'A', threadUrl: 'https://f/t', threadTitle: 'T', extra: 1 };
    assert.equal((await ingest({ source: 'extension', draft: draft(), forum })).status, 200);
    assert.deepEqual(captured[0].payload['forum'], { slug: 'a', name: 'A', threadUrl: 'https://f/t', threadTitle: 'T' });
    captured = [];
    for (const bad of ['x', { slug: 'a', name: 'A' }, { slug: '', name: 'A', threadUrl: 'u' }, { slug: 'a', name: 'A', threadUrl: 'u', threadTitle: 5 }]) {
      assert.equal((await ingest({ source: 'extension', draft: draft(), forum: bad })).status, 400);
    }
    assert.equal(captured.length, 0);
  });
  it('forwards only source, sourceId, draft and embedding to api_ingest_competition', async () => {
    captured = [];
    const response = await ingest({
      source: 'extension',
      sourceId: 'abc',
      status: 'live',
      competitionStatus: 'live',
      isAdmin: true,
      draft: draft({ status: 'live', competitionStatus: 'live', id: 'x', competitionId: 'y', surprise: 1, promoter: 'BBC' }),
      embedding: vector(768),
    });
    assert.equal(response.status, 200);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].fn, 'api_ingest_competition');
    const payload = captured[0].payload;
    assert.deepEqual(Object.keys(payload).sort(), ['draft', 'embedding', 'source', 'sourceId']);
    const sent = payload['draft'] as Record<string, unknown>;
    assert.equal(sent['status'], undefined);
    assert.equal(sent['competitionStatus'], undefined);
    assert.deepEqual(Object.keys(sent).sort(), Object.keys(draft({ promoter: 'BBC' })).sort());
    assert.equal(sent['promoter'], 'BBC');
  });

  it('rejects embeddings that are not 768 finite numbers and accepts 768 or null', async () => {
    captured = [];
    for (const embedding of [vector(767), vector(769), [...vector(767), 'x'], 'nope', {}]) {
      assert.equal((await ingest({ source: 'extension', draft: draft(), embedding })).status, 400);
    }
    // JSON turns NaN into null, so an in-array NaN arrives as null and is rejected.
    const nan = await fetch(`${baseUrl}/api/ingest/drafts`, {
      method: 'POST',
      headers: { ...json(), 'x-service-key': KEY },
      body: JSON.stringify({ source: 'extension', draft: draft(), embedding: [...vector(767), Number.NaN] }),
    });
    assert.equal(nan.status, 400);
    assert.equal(captured.length, 0);
    assert.equal((await ingest({ source: 'extension', draft: draft(), embedding: vector(768) })).status, 200);
    assert.equal((await ingest({ source: 'extension', draft: draft(), embedding: null })).status, 200);
    assert.equal((await ingest({ source: 'extension', draft: draft() })).status, 200);
  });

  it('rejects malformed drafts', async () => {
    for (const bad of [
      draft({ title: '' }),
      draft({ url: 5 }),
      draft({ entryQuestions: 'x' }),
      draft({ labels: ['not-a-label'] }),
      draft({ labels: 'other' }),
    ]) {
      assert.equal((await ingest({ source: 'extension', draft: bad })).status, 400);
    }
    assert.equal((await ingest({ source: 'extension' })).status, 400);
    assert.equal((await ingest({ draft: draft() })).status, 400);
  });
});
describe('ingest-api user routes', () => {
  it('requires admin for review action and delete', async () => {
    for (const path of ['/api/review/action', '/api/review/delete']) {
      const post = (token?: string) =>
        fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: json(token),
          body: JSON.stringify({ competitionId: COMP_ID, action: 'approve' }),
        });
      assert.equal((await post()).status, 401, path);
      assert.equal((await post('user-token')).status, 403, path);
      assert.equal((await post('admin-token')).status, 200, path);
    }
  });

  it('takes userId from the token for tracking and comments', async () => {
    captured = [];
    assert.equal(
      (await fetch(`${baseUrl}/api/tracking`, { method: 'POST', headers: json(), body: '{}' })).status,
      401,
    );
    await fetch(`${baseUrl}/api/tracking`, {
      method: 'POST',
      headers: json('user-token'),
      body: JSON.stringify({ competitionId: COMP_ID, state: 'entered', userId: 'spoof' }),
    });
    assert.equal(captured[0].fn, 'api_set_tracking');
    assert.equal(captured[0].payload['userId'], USER_ID);
    const comment = await fetch(`${baseUrl}/api/comments`, {
      method: 'POST',
      headers: json('user-token'),
      body: JSON.stringify({ competitionId: COMP_ID, body: 'hi', userId: 'spoof' }),
    });
    assert.equal(comment.status, 201);
    assert.equal(captured[1].payload['userId'], USER_ID);
    assert.equal((await fetch(`${baseUrl}/api/comments`, { method: 'POST', headers: json(), body: '{}' })).status, 401);
  });

  it('accepts a report from a signed-in person and rate limits them', async () => {
    now += 120_000;
    const report = (token?: string) =>
      fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: json(token),
        body: JSON.stringify({ competitionId: COMP_ID, reason: 'dead-link', userId: 'spoof' }),
      });
    assert.equal((await report()).status, 401);
    captured = [];
    assert.equal((await report('user-token')).status, 201);
    assert.equal(captured[0].fn, 'api_report_competition');
    assert.equal(captured[0].payload['userId'], USER_ID);
    assert.equal(captured[0].payload['reason'], 'dead-link');
    for (let i = 0; i < 9; i += 1) {
      await report('user-token');
    }
    assert.equal((await report('user-token')).status, 429);
  });

  it('triages a report only for admins and records the admin who did it', async () => {
    const resolve = (token?: string) =>
      fetch(`${baseUrl}/api/review/report`, {
        method: 'POST',
        headers: json(token),
        body: JSON.stringify({ reportId: COMP_ID, status: 'resolved' }),
      });
    assert.equal((await resolve()).status, 401);
    assert.equal((await resolve('user-token')).status, 403);
    captured = [];
    assert.equal((await resolve('admin-token')).status, 200);
    assert.equal(captured[0].fn, 'api_resolve_report');
    assert.equal(captured[0].payload['userId'], ADMIN_ID);
    assert.equal(captured[0].payload['status'], 'resolved');
  });

  it('takes capture reports and clears only with the service key', async () => {
    const CAPTURE_ID = '00000000-0000-4000-8000-0000000000cc';
    const event = {
      id: CAPTURE_ID,
      pageUrl: 'https://forum.example.com/t/1',
      pageTitle: 'Thread',
      entryUrl: 'https://brand.example.com/win',
      capturedAt: '2025-01-01T00:00:00.000Z',
      status: 'failed',
      attempts: 3,
      error: 'boom',
      competitions: [],
      warnings: [],
      pageText: 'text',
      updatedAt: '2025-01-01T00:00:01.000Z',
      extra: 'dropped',
    };
    const post = (path: string, body: unknown, headers: Record<string, string> = { 'x-service-key': KEY }) =>
      fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    captured = [];
    assert.equal((await post('/api/ingest/captures', event, {})).status, 401);
    assert.equal((await post('/api/ingest/captures', event, { authorization: 'Bearer admin-token' })).status, 401);
    assert.equal((await post('/api/ingest/captures/clear', { id: CAPTURE_ID }, {})).status, 401);
    assert.equal(captured.length, 0);
    assert.equal((await post('/api/ingest/captures', { ...event, id: 'nope' })).status, 400);
    assert.equal((await post('/api/ingest/captures', { ...event, pageUrl: undefined })).status, 400);
    assert.equal((await post('/api/ingest/captures', { ...event, attempts: 'x' })).status, 400);
    assert.equal((await post('/api/ingest/captures/clear', { id: 'nope' })).status, 400);
    assert.equal(captured.length, 0);
    assert.equal((await post('/api/ingest/captures', event)).status, 200);
    const { extra: _extra, ...allowed } = event;
    assert.equal(captured[0].fn, 'api_report_capture');
    assert.deepEqual(captured[0].payload, allowed);
    assert.equal((await post('/api/ingest/captures/clear', { id: CAPTURE_ID })).status, 200);
    assert.equal(captured[1].fn, 'api_clear_capture');
    assert.deepEqual(captured[1].payload, { id: CAPTURE_ID });
  });
  it('refuses account delete for admins and rate limits users', async () => {
    const del = (token: string) =>
      fetch(`${baseUrl}/api/me/delete`, {
        method: 'POST',
        headers: json(token),
        body: JSON.stringify({ confirmEmail: 'x@example.com' }),
      });
    now += 120_000;
    assert.equal((await del('admin-token')).status, 409);
    now += 120_000;
    assert.equal((await del('user-token')).status, 200);
    assert.equal((await del('user-token')).status, 200);
    assert.equal((await del('user-token')).status, 429);
  });
});

describe('ingest-api routing', () => {
  it('answers 404 for read and capture paths and 405 for a wrong method', async () => {
    captured = [];
    for (const path of ['/api/competitions/list', '/api/extension/capture']) {
      const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: json('admin-token'), body: '{}' });
      assert.equal(response.status, 404, path);
    }
    assert.equal((await fetch(`${baseUrl}/api/me`, { headers: bearer('user-token') })).status, 404);
    const wrongMethod = await fetch(`${baseUrl}/api/ingest/drafts`);
    assert.equal(wrongMethod.status, 405);
    assert.equal(((await wrongMethod.json()) as { error: { code: string } }).error.code, 'method_not_allowed');
    assert.equal((await fetch(`${baseUrl}/api/health`, { method: 'POST', body: '{}' })).status, 405);
    const unknown = await fetch(`${baseUrl}/api/nope`, { method: 'POST', body: '{}' });
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as { error: { message: string } }).error.message, 'No route for POST /api/nope');
    const options = await fetch(`${baseUrl}/api/ingest/drafts`, { method: 'OPTIONS', headers: { origin: 'http://localhost:4200' } });
    assert.equal(options.status, 204);
    assert.equal(captured.length, 0);
    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
  });
});

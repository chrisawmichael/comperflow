import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { AuthError } from '../src/auth';
import { READ_FUNCTIONS, type SqlFunction } from '../src/db';
import { createReadApiServer } from '../src/read-api';

interface Captured {
  fn: SqlFunction;
  payload: Record<string, unknown>;
}

const USER_ID = '00000000-0000-4000-8000-0000000000aa';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000bb';
const COMP_ID = '00000000-0000-4000-8000-0000000000dd';

let server: Server;
let baseUrl: string;
let captured: Captured[] = [];
let dbDown = false;
let now = 1_000;

async function fakeCall<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
  assert.ok((READ_FUNCTIONS as readonly string[]).includes(fn), `read-api called non-read function ${fn}`);
  if (fn === 'api_auth_identity') {
    const id = payload['userId'];
    return { id, email: id === ADMIN_ID ? 'admin@gmail.com' : 'user@example.com', emailVerified: true } as T;
  }
  captured.push({ fn, payload });
  if (dbDown && fn === 'api_dashboard_stats') {
    throw new Error('connection refused');
  }
  if (fn === 'api_get_capture_page' && payload['id'] === '00000000-0000-4000-8000-0000000000ee') {
    return null as T;
  }
  if (fn === 'api_get_competition' && payload['competitionId'] !== COMP_ID) {
    return null as T;
  }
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

before(async () => {
  server = createReadApiServer({
    call: fakeCall,
    auth: { verifier: fakeVerifier, adminEmails: ['admin@gmail.com'] },
    publicConfig: { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' },
    allowedOrigins: ['http://localhost:4200'],
    accountRateLimit: { limit: 2, windowMs: 60_000, now: () => now },
    log: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('test server did not expose a port');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

describe('read-api', () => {
  it('answers health from dashboard stats and degrades when the database is down', async () => {
    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
    dbDown = true;
    const down = await fetch(`${baseUrl}/api/health`);
    dbDown = false;
    assert.equal(down.status, 503);
    assert.equal(((await down.json()) as { status: string }).status, 'degraded');
  });

  it('serves public routes anonymously', async () => {
    captured = [];
    for (const [path, fn] of [
      ['/api/labels', 'api_list_labels'],
      ['/api/competition-types', 'api_list_competition_types'],
      ['/api/forums', 'api_list_forums'],
    ] as const) {
      const response = await fetch(`${baseUrl}${path}`);
      assert.equal(response.status, 200, path);
      assert.equal(captured.at(-1)?.fn, fn);
    }
    const config = await fetch(`${baseUrl}/api/config`);
    assert.equal(config.status, 200);
    assert.deepEqual(await config.json(), { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' });
  });

  it('lists competitions with a default limit and only the verified userId', async () => {
    captured = [];
    const anon = await fetch(`${baseUrl}/api/competitions/list`, {
      method: 'POST',
      headers: json(),
      body: JSON.stringify({ userId: 'spoof' }),
    });
    assert.equal(anon.status, 200);
    assert.equal(captured[0].payload['userId'], undefined);
    assert.ok(typeof captured[0].payload['limit'] === 'number');

    captured = [];
    await fetch(`${baseUrl}/api/competitions/list`, {
      method: 'POST',
      headers: json('user-token'),
      body: JSON.stringify({ userId: 'spoof', limit: 5 }),
    });
    assert.equal(captured[0].payload['userId'], USER_ID);
    assert.equal(captured[0].payload['limit'], 5);
  });

  it('summarises the list filters anonymously, with only the verified userId and no sort or paging', async () => {
    captured = [];
    const anon = await fetch(`${baseUrl}/api/competitions/summary`, {
      method: 'POST',
      headers: json(),
      body: JSON.stringify({ userId: 'spoof', search: 'car', labels: ['cars'], sort: 'title', limit: 5, offset: 5 }),
    });
    assert.equal(anon.status, 200);
    assert.equal(captured[0].fn, 'api_competitions_summary');
    assert.deepEqual(captured[0].payload, { search: 'car', labels: ['cars'] });

    captured = [];
    await fetch(`${baseUrl}/api/competitions/summary`, {
      method: 'POST',
      headers: json('user-token'),
      body: JSON.stringify({ userId: 'spoof', trackingState: 'entered' }),
    });
    assert.deepEqual(captured[0].payload, { trackingState: 'entered', userId: USER_ID });
  });

  it('rejects a summary request whose body is not a JSON object', async () => {
    for (const body of ['{nope', '[]']) {
      const response = await fetch(`${baseUrl}/api/competitions/summary`, { method: 'POST', headers: json(), body });
      assert.equal(response.status, 400, body);
    }
  });

  it('serves competition detail, 404 for unknown and 400 for a bad id', async () => {
    assert.equal((await fetch(`${baseUrl}/api/competitions/${COMP_ID}`)).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/competitions/00000000-0000-4000-8000-0000000000ee`)).status,
      404,
    );
    assert.equal((await fetch(`${baseUrl}/api/competitions/nope`)).status, 400);
  });

  it('requires a user for /api/me and reports admin status', async () => {
    assert.equal((await fetch(`${baseUrl}/api/me`)).status, 401);
    const user = await fetch(`${baseUrl}/api/me`, { headers: bearer('user-token') });
    assert.deepEqual(await user.json(), { id: USER_ID, email: 'user@example.com', isAdmin: false });
    const admin = await fetch(`${baseUrl}/api/me`, { headers: bearer('admin-token') });
    assert.equal(((await admin.json()) as { isAdmin: boolean }).isAdmin, true);
  });

  it('protects admin routes: 401 without a token, 403 for a user, 200 for an admin', async () => {
    for (const [method, path] of [
      ['GET', '/api/stats'],
      ['GET', '/api/label-suggestions'],
      ['POST', '/api/review/queue'],
      ['POST', '/api/review/reports'],
    ] as const) {
      const init = (token?: string) => ({ method, headers: json(token), body: method === 'POST' ? '{}' : undefined });
      assert.equal((await fetch(`${baseUrl}${path}`, init())).status, 401, path);
      assert.equal((await fetch(`${baseUrl}${path}`, init('user-token'))).status, 403, path);
      assert.equal((await fetch(`${baseUrl}${path}`, init('admin-token'))).status, 200, path);
    }
  });

  it('lists captures and serves page text for admins only', async () => {
    const CAPTURE_ID = '00000000-0000-4000-8000-0000000000cc';
    const post = (path: string, body: unknown, token?: string) =>
      fetch(`${baseUrl}${path}`, { method: 'POST', headers: json(token), body: JSON.stringify(body) });
    for (const path of ['/api/review/captures', '/api/review/capture-page']) {
      assert.equal((await post(path, { id: CAPTURE_ID })).status, 401, path);
      assert.equal((await post(path, { id: CAPTURE_ID }, 'user-token')).status, 403, path);
    }
    captured = [];
    assert.equal((await post('/api/review/captures', { status: 'failed', limit: 5 }, 'admin-token')).status, 200);
    assert.equal(captured[0].fn, 'api_review_captures');
    assert.deepEqual(captured[0].payload, { status: 'failed', limit: 5 });
    assert.equal((await post('/api/review/capture-page', { id: 'nope' }, 'admin-token')).status, 400);
    assert.equal((await post('/api/review/capture-page', {}, 'admin-token')).status, 400);
    assert.equal((await post('/api/review/capture-page', { id: CAPTURE_ID }, 'admin-token')).status, 200);
    assert.equal(captured.at(-1)?.fn, 'api_get_capture_page');
    assert.deepEqual(captured.at(-1)?.payload, { id: CAPTURE_ID });
    const missing = await post('/api/review/capture-page', { id: '00000000-0000-4000-8000-0000000000ee' }, 'admin-token');
    assert.equal(missing.status, 404);
  });
  it('lists the pages a listing was captured from for admins only', async () => {
    const path = '/api/review/competition-captures';
    const post = (body: unknown, token?: string) =>
      fetch(`${baseUrl}${path}`, { method: 'POST', headers: json(token), body: JSON.stringify(body) });
    assert.equal((await post({ competitionId: COMP_ID })).status, 401);
    assert.equal((await post({ competitionId: COMP_ID }, 'user-token')).status, 403);
    assert.equal((await post({ competitionId: 'nope' }, 'admin-token')).status, 400);
    captured = [];
    assert.equal((await post({ competitionId: COMP_ID, extra: 1 }, 'admin-token')).status, 200);
    assert.equal(captured[0].fn, 'api_competition_captures');
    assert.deepEqual(captured[0].payload, { competitionId: COMP_ID });
  });

  it('limits account export per user', async () => {
    now += 120_000;
    const get = () => fetch(`${baseUrl}/api/me/export`, { headers: bearer('user-token') });
    assert.equal((await get()).status, 200);
    assert.equal((await get()).status, 200);
    const limited = await get();
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after'));
  });

  it('answers 404 for write and capture paths and 405 for a wrong method on a read path', async () => {
    captured = [];
    for (const path of ['/api/tracking', '/api/review/action', '/api/ingest/drafts', '/api/extension/capture']) {
      const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: json('admin-token'), body: '{}' });
      assert.equal(response.status, 404, path);
    }
    assert.equal(captured.length, 0);
    assert.equal((await fetch(`${baseUrl}/api/labels`, { method: 'POST', headers: json(), body: '{}' })).status, 405);
    assert.equal((await fetch(`${baseUrl}/api/review/queue`)).status, 405);
    const detail = await fetch(`${baseUrl}/api/competitions/${COMP_ID}`, { method: 'POST', headers: json(), body: '{}' });
    assert.equal(detail.status, 405);
    assert.equal(((await detail.json()) as { error: { code: string } }).error.code, 'method_not_allowed');
    const unknown = await fetch(`${baseUrl}/api/nope`);
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as { error: { message: string } }).error.message, 'No route for GET /api/nope');
  });
  it('answers OPTIONS with 204 and CORS headers on any path', async () => {
    const response = await fetch(`${baseUrl}/api/nope`, { method: 'OPTIONS', headers: { origin: 'http://localhost:4200' } });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:4200');
  });

  it('only allows configured origins and no extension origins', async () => {
    const ok = await fetch(`${baseUrl}/api/labels`, { headers: { origin: 'http://localhost:4200' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:4200');
    const ext = await fetch(`${baseUrl}/api/labels`, { headers: { origin: 'chrome-extension://abc' } });
    assert.equal(ext.headers.get('access-control-allow-origin'), null);
  });
});

import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApiServer } from '../src/api';
import { AuthError } from '../src/auth';
import type { SqlFunction } from '../src/db';

interface Captured {
  fn: SqlFunction;
  payload: Record<string, unknown>;
}

let server: Server;
let baseUrl: string;
let captured: Captured[] = [];
let identityCalls = 0;
let mode: 'ok' | 'db_down' | 'reject' | 'no_export' = 'ok';

async function fakeCall<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
  if (fn !== 'api_auth_identity') {
    // Identity lookups are the auth layer's own call, not the route's.
    captured.push({ fn, payload });
  }

  if (mode === 'db_down' && fn === 'api_dashboard_stats') {
    throw new Error('connection refused');
  }
  if (mode === 'reject' && fn !== 'api_auth_identity') {
    throw Object.assign(new Error('Invalid tracking state: weird'), { code: '22023' });
  }
  if (fn === 'api_auth_identity') {
    identityCalls += 1;
    const id = payload['userId'];
    const email = id === ADMIN_ID ? 'admin@gmail.com' : 'user@example.com';
    return { id, email, emailVerified: true } as T;
  }
  if (fn === 'api_get_competition' || (fn === 'api_export_my_data' && mode === 'no_export')) {
    return null as T;
  }
  return { fn, payload } as T;
}

const USER_ID = '00000000-0000-4000-8000-0000000000aa';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000bb';
const SPOOF_ID = '00000000-0000-4000-8000-0000000000cc';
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
  server = createApiServer({
    call: fakeCall,
    auth: { verifier: fakeVerifier, adminEmails: ['admin@gmail.com'] },
    publicConfig: { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' },
    allowedOrigins: ['http://localhost:4200'],
    log: () => undefined,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('API test server did not expose a port');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

describe('API server', () => {
  it('serves health from the dashboard stats function', async () => {
    captured = [];
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { status: string };
    assert.equal(body.status, 'ok');
    assert.equal(captured[0].fn, 'api_dashboard_stats');
  });

  it('forwards list payloads and applies the default page size', async () => {
    captured = [];
    const response = await fetch(`${baseUrl}/api/competitions/list`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ category: 'gaming' }),
    });

    assert.equal(response.status, 200);
    assert.equal(captured[0].fn, 'api_list_competitions');
    assert.equal(captured[0].payload['limit'], 100);
    assert.equal(captured[0].payload['category'], 'gaming');
  });

  it('validates required fields before touching the database', async () => {
    captured = [];
    const response = await fetch(`${baseUrl}/api/tracking`, {
      method: 'POST',
      headers: json('user-token'),
      body: JSON.stringify({ competitionId: 'c' }),
    });

    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'invalid_request');
    assert.equal(captured.length, 0);
  });

  it('forwards delete requests and validates the competition id', async () => {
    captured = [];
    const bad = await fetch(`${baseUrl}/api/review/delete`, {
      method: 'POST',
      headers: json('admin-token'),
      body: JSON.stringify({ competitionId: 'nope' }),
    });
    assert.equal(bad.status, 400);
    assert.equal(captured.length, 0);
    const id = '00000000-0000-4000-8000-000000000099';
    const ok = await fetch(`${baseUrl}/api/review/delete`, {
      method: 'POST',
      headers: json('admin-token'),
      body: JSON.stringify({ competitionId: id }),
    });
    assert.equal(ok.status, 200);
    assert.equal(captured[0].fn, 'api_delete_competition');
    assert.equal(captured[0].payload['competitionId'], id);
  });
  it('rejects malformed JSON', async () => {
    const response = await fetch(`${baseUrl}/api/review/queue`, {
      method: 'POST',
      headers: json('admin-token'),
      body: '{not-json',
    });
    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'invalid_json');
  });

  it('returns 404 for an unknown competition and 400 for a bad UUID', async () => {
    const badUuid = await fetch(`${baseUrl}/api/competitions/nope`);
    assert.equal(badUuid.status, 400);

    const missing = await fetch(`${baseUrl}/api/competitions/00000000-0000-4000-8000-000000000099`);
    assert.equal(missing.status, 404);
  });

  it('returns 404 for unknown routes and 405 for the wrong method', async () => {
    const unknown = await fetch(`${baseUrl}/api/nothing`);
    assert.equal(unknown.status, 404);

    const wrongMethod = await fetch(`${baseUrl}/api/stats`, { method: 'POST', headers: bearer('admin-token') });
    assert.equal(wrongMethod.status, 405);
    const wrongSuggestions = await fetch(`${baseUrl}/api/label-suggestions`, { method: 'POST', headers: bearer('admin-token') });
    assert.equal(wrongSuggestions.status, 405);
  });

  it('maps database validation errors to 400 responses', async () => {
    mode = 'reject';
    try {
      const response = await fetch(`${baseUrl}/api/tracking`, {
        method: 'POST',
        headers: json('user-token'),
        body: JSON.stringify({ competitionId: 'c', state: 'strange' }),
      });
      assert.equal(response.status, 400);
      const body = (await response.json()) as { error: { code: string; message: string } };
      assert.equal(body.error.code, 'invalid_request');
      assert.match(body.error.message, /Invalid tracking state/);
    } finally {
      mode = 'ok';
    }
  });

  it('reports degraded health when the database is unavailable', async () => {
    mode = 'db_down';
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 503);
    } finally {
      mode = 'ok';
    }
  });

  it('only reflects allowed origins in CORS headers', async () => {
    const allowed = await fetch(`${baseUrl}/api/labels`, { headers: { origin: 'http://localhost:4200' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:4200');

    const denied = await fetch(`${baseUrl}/api/labels`, { headers: { origin: 'https://evil.example' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);

    const preflight = await fetch(`${baseUrl}/api/tracking`, {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:4200' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:4200');
    assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /authorization/);
  });
});

const COMPETITION_ID = '00000000-0000-4000-8000-000000000099';

describe('API authentication', () => {
  it('rejects tracking and comments without a token and never calls the database', async () => {
    for (const path of ['/api/tracking', '/api/comments']) {
      captured = [];
      const response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: json(),
        body: JSON.stringify({ competitionId: COMPETITION_ID, state: 'interested', body: 'hi' }),
      });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('www-authenticate'), 'Bearer');
      const body = (await response.json()) as { error: { code: string } };
      assert.equal(body.error.code, 'unauthorized');
      assert.equal(captured.length, 0);
    }
  });

  it('rejects an invalid token on a required route', async () => {
    const response = await fetch(`${baseUrl}/api/tracking`, {
      method: 'POST',
      headers: json('bogus'),
      body: JSON.stringify({ competitionId: COMPETITION_ID, state: 'interested' }),
    });
    assert.equal(response.status, 401);
  });

  it('overwrites a spoofed body userId with the token user', async () => {
    for (const [path, fn] of [
      ['/api/tracking', 'api_set_tracking'],
      ['/api/comments', 'api_add_comment'],
    ] as const) {
      captured = [];
      const response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: json('user-token'),
        body: JSON.stringify({ userId: SPOOF_ID, competitionId: COMPETITION_ID, state: 'interested', body: 'hi' }),
      });
      assert.ok(response.status === 200 || response.status === 201);
      assert.equal(captured[0].fn, fn);
      assert.equal(captured[0].payload['userId'], USER_ID);
    }
  });

  it('sends no userId on list without a token, even if one is supplied', async () => {
    captured = [];
    const response = await fetch(`${baseUrl}/api/competitions/list`, {
      method: 'POST',
      headers: json(),
      body: JSON.stringify({ userId: SPOOF_ID }),
    });
    assert.equal(response.status, 200);
    assert.equal('userId' in captured[0].payload, false);
  });

  it('sends the token user id on list and ignores a spoofed one', async () => {
    captured = [];
    const response = await fetch(`${baseUrl}/api/competitions/list`, {
      method: 'POST',
      headers: json('user-token'),
      body: JSON.stringify({ userId: SPOOF_ID }),
    });
    assert.equal(response.status, 200);
    assert.equal(captured[0].payload['userId'], USER_ID);
  });

  it('treats an invalid token on list as anonymous', async () => {
    captured = [];
    const response = await fetch(`${baseUrl}/api/competitions/list`, {
      method: 'POST',
      headers: json('bogus'),
      body: JSON.stringify({ userId: SPOOF_ID }),
    });
    assert.equal(response.status, 200);
    assert.equal('userId' in captured[0].payload, false);
  });

  it('takes the detail userId from the token and ignores the query string', async () => {
    captured = [];
    await fetch(`${baseUrl}/api/competitions/${COMPETITION_ID}?userId=${SPOOF_ID}`, {
      headers: bearer('user-token'),
    });
    assert.equal(captured[0].payload['userId'], USER_ID);
    captured = [];
    await fetch(`${baseUrl}/api/competitions/${COMPETITION_ID}?userId=${SPOOF_ID}`);
    assert.equal(captured[0].payload['userId'], undefined);
  });

  it('protects review routes and stats: 401 without token, 403 for non-admin, 200 for admin', async () => {
    const routes: Array<[string, string, string]> = [
      ['POST', '/api/review/queue', '{}'],
      ['POST', '/api/review/action', JSON.stringify({ competitionId: COMPETITION_ID, action: 'approve' })],
      ['POST', '/api/review/delete', JSON.stringify({ competitionId: COMPETITION_ID })],
      ['GET', '/api/stats', ''],
      ['GET', '/api/label-suggestions', ''],
    ];
    for (const [method, path, body] of routes) {
      const init = (token?: string): RequestInit => ({
        method,
        headers: json(token),
        ...(method === 'POST' ? { body } : {}),
      });
      captured = [];
      assert.equal((await fetch(`${baseUrl}${path}`, init())).status, 401, `${path} anonymous`);
      assert.equal(captured.length, 0);
      assert.equal((await fetch(`${baseUrl}${path}`, init('user-token'))).status, 403, `${path} non-admin`);
      assert.equal((await fetch(`${baseUrl}${path}`, init('admin-token'))).status, 200, `${path} admin`);
      if (path === '/api/label-suggestions') {
        assert.equal(captured[0].fn, 'api_label_suggestions');
      }
    }
  });

  it('returns the signed-in user and admin flag from /api/me', async () => {
    assert.equal((await fetch(`${baseUrl}/api/me`)).status, 401);
    const user = await (await fetch(`${baseUrl}/api/me`, { headers: bearer('user-token') })).json();
    assert.deepEqual(user, { id: USER_ID, email: 'user@example.com', isAdmin: false });
    const admin = await (await fetch(`${baseUrl}/api/me`, { headers: bearer('admin-token') })).json();
    assert.deepEqual(admin, { id: ADMIN_ID, email: 'admin@gmail.com', isAdmin: true });
  });

  it('serves public config without a token', async () => {
    const response = await fetch(`${baseUrl}/api/config`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'anon-key' });
  });

  it('keeps extension routes, jobs and open lookups reachable without a token', async () => {
    const capture = await fetch(`${baseUrl}/api/extension/capture`, {
      method: 'POST',
      headers: json(),
      body: JSON.stringify({ url: 'https://example.com', title: 't', text: 'x' }),
    });
    assert.equal(capture.status, 503);
    assert.equal(((await capture.json()) as { error: { code: string } }).error.code, 'llm_unavailable');
    const enter = await fetch(`${baseUrl}/api/extension/enter`, {
      method: 'POST',
      headers: json(),
      body: JSON.stringify({ url: 'https://example.com' }),
    });
    assert.equal(enter.status, 503);
    assert.equal(((await enter.json()) as { error: { code: string } }).error.code, 'llm_unavailable');
    assert.equal((await fetch(`${baseUrl}/api/extension/jobs/missing`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/labels`)).status, 200);
  });

  it('answers 503 on required routes and stays anonymous on optional ones without an auth option', async () => {
    const bare = createApiServer({ call: fakeCall, log: () => undefined });
    await new Promise<void>((resolve) => bare.listen(0, '127.0.0.1', resolve));
    const address = bare.address();
    if (!address || typeof address === 'string') {
      throw new Error('API test server did not expose a port');
    }
    const url = `http://127.0.0.1:${address.port}`;
    try {
      const tracking = await fetch(`${url}/api/tracking`, {
        method: 'POST',
        headers: json('user-token'),
        body: JSON.stringify({ competitionId: COMPETITION_ID, state: 'interested' }),
      });
      assert.equal(tracking.status, 503);
      assert.equal(((await tracking.json()) as { error: { code: string } }).error.code, 'auth_unavailable');
      assert.equal((await fetch(`${url}/api/stats`, { headers: bearer('admin-token') })).status, 503);
      assert.equal((await fetch(`${url}/api/label-suggestions`, { headers: bearer('admin-token') })).status, 503);
      assert.equal((await fetch(`${url}/api/config`)).status, 503);
      const list = await fetch(`${url}/api/competitions/list`, {
        method: 'POST',
        headers: json('user-token'),
        body: '{}',
      });
      assert.equal(list.status, 200);
    } finally {
      await new Promise<void>((resolve, reject) => bare.close((error) => (error ? reject(error) : resolve())));
    }
  });
  describe('account export and delete', () => {
    const post = (token: string | undefined, body: unknown, base = baseUrl) =>
      fetch(`${base}/api/me/delete`, { method: 'POST', headers: json(token), body: JSON.stringify(body) });
    const ownCalls = () => captured.filter((c) => c.fn === 'api_export_my_data' || c.fn === 'api_delete_account');
    it('answers 401 without a database call on both routes', async () => {
      captured = [];
      for (const token of [undefined, 'bad-token']) {
        const headers = token ? bearer(token) : {};
        assert.equal((await fetch(`${baseUrl}/api/me/export`, { headers })).status, 401);
        assert.equal((await post(token, { confirmEmail: 'user@example.com' })).status, 401);
      }
      assert.equal(ownCalls().length, 0);
    });
    it('exports using the token user id and ignores a spoofed query id', async () => {
      captured = [];
      const response = await fetch(`${baseUrl}/api/me/export?userId=${SPOOF_ID}`, { headers: bearer('user-token') });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-disposition') ?? '', /^attachment; filename="comp-pulse-data-\d{4}-\d{2}-\d{2}\.json"$/);
      assert.deepEqual(ownCalls(), [{ fn: 'api_export_my_data', payload: { userId: USER_ID } }]);
    });
    it('answers 404 when the export function finds no user', async () => {
      mode = 'no_export';
      try {
        const response = await fetch(`${baseUrl}/api/me/export`, { headers: bearer('user-token') });
        assert.equal(response.status, 404);
      } finally {
        mode = 'ok';
      }
    });
    it('deletes using the token user id and ignores a spoofed body id', async () => {
      captured = [];
      const response = await post('user-token', { userId: SPOOF_ID, confirmEmail: 'user@example.com' });
      assert.equal(response.status, 200);
      assert.deepEqual(ownCalls(), [
        { fn: 'api_delete_account', payload: { userId: USER_ID, confirmEmail: 'user@example.com' } },
      ]);
    });
    it('requires confirmEmail before touching the database', async () => {
      captured = [];
      const response = await post('user-token', {});
      assert.equal(response.status, 400);
      assert.equal(ownCalls().length, 0);
    });
    it('refuses to delete an administrator without a database call', async () => {
      captured = [];
      const response = await post('admin-token', { confirmEmail: 'admin@gmail.com' });
      assert.equal(response.status, 409);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'conflict');
      assert.equal(ownCalls().length, 0);
    });
    it('maps a database confirmation mismatch to 400', async () => {
      mode = 'reject';
      try {
        assert.equal((await post('user-token', { confirmEmail: 'wrong@example.com' })).status, 400);
      } finally {
        mode = 'ok';
      }
    });
    it('rate limits per user with a retry-after header', async () => {
      const limited = createApiServer({
        call: fakeCall,
        auth: { verifier: fakeVerifier, adminEmails: ['admin@gmail.com'] },
        accountRateLimit: { limit: 2, windowMs: 60_000 },
        log: () => undefined,
      });
      await new Promise<void>((resolve) => limited.listen(0, '127.0.0.1', resolve));
      const address = limited.address();
      if (!address || typeof address === 'string') {
        throw new Error('API test server did not expose a port');
      }
      const url = `http://127.0.0.1:${address.port}`;
      try {
        const get = (token: string) => fetch(`${url}/api/me/export`, { headers: bearer(token) });
        assert.equal((await get('user-token')).status, 200);
        assert.equal((await get('user-token')).status, 200);
        const blocked = await get('user-token');
        assert.equal(blocked.status, 429);
        assert.ok(Number(blocked.headers.get('retry-after')) > 0);
        assert.equal(((await blocked.json()) as { error: { code: string } }).error.code, 'rate_limited');
        assert.equal((await get('admin-token')).status, 200);
        // The delete bucket is separate from the export bucket.
        assert.equal((await post('user-token', { confirmEmail: 'user@example.com' }, url)).status, 200);
      } finally {
        await new Promise<void>((resolve, reject) => limited.close((error) => (error ? reject(error) : resolve())));
      }
    });
  });
});

describe('authentication modes', () => {
  const brokenVerifier = {
    async verify(): Promise<never> {
      throw new Error('jwks unreachable');
    },
  };

  async function withServer(
    verifier: typeof fakeVerifier | typeof brokenVerifier,
    run: (url: string) => Promise<void>,
    extra: { accountRateLimit?: { limit: number; windowMs: number } } = {},
  ): Promise<void> {
    const local = createApiServer({
      call: fakeCall,
      auth: { verifier, adminEmails: ['admin@gmail.com'] },
      log: () => undefined,
      ...extra,
    });
    await new Promise<void>((resolve) => local.listen(0, '127.0.0.1', resolve));
    const address = local.address();
    if (!address || typeof address === 'string') {
      throw new Error('API test server did not expose a port');
    }
    try {
      await run(`http://127.0.0.1:${address.port}`);
    } finally {
      await new Promise<void>((resolve, reject) => local.close((error) => (error ? reject(error) : resolve())));
    }
  }

  const listPost = (url: string, token?: string) =>
    fetch(`${url}/api/competitions/list`, { method: 'POST', headers: json(token), body: JSON.stringify({ userId: SPOOF_ID }) });

  it('looks the identity up once per request on /api/me and /api/me/delete', async () => {
    identityCalls = 0;
    const me = await fetch(`${baseUrl}/api/me`, { headers: bearer('admin-token') });
    assert.deepEqual(await me.json(), { id: ADMIN_ID, email: 'admin@gmail.com', isAdmin: true });
    assert.equal(identityCalls, 1);

    identityCalls = 0;
    const removal = await fetch(`${baseUrl}/api/me/delete`, {
      method: 'POST',
      headers: json('admin-token'),
      body: JSON.stringify({ confirmEmail: 'admin@gmail.com' }),
    });
    assert.equal(removal.status, 409);
    assert.equal(identityCalls, 1);
  });

  it('answers 503 on a required route when the verifier fails for another reason', async () => {
    await withServer(brokenVerifier, async (url) => {
      const response = await fetch(`${url}/api/me`, { headers: bearer('user-token') });
      assert.equal(response.status, 503);
      assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'auth_unavailable');
    });
  });

  it('treats an invalid token or a failing verifier as anonymous on optional routes', async () => {
    const userIdOf = (body: unknown): unknown => (body as { payload: Record<string, unknown> }).payload['userId'];
    const detailId = '00000000-0000-4000-8000-0000000000dd';
    const check = async (url: string, token: string) => {
      captured = [];
      const list = await listPost(url, token);
      assert.equal(list.status, 200);
      assert.equal(userIdOf(await list.json()), undefined);
      const detail = await fetch(`${url}/api/competitions/${detailId}`, { headers: bearer(token) });
      // The fake answers null for competition detail (404); the call must still have been anonymous.
      assert.equal(detail.status, 404);
      const call = captured.find((c) => c.fn === 'api_get_competition');
      assert.equal(call?.payload['userId'], undefined);
    };
    await check(baseUrl, 'bad-token');
    await withServer(brokenVerifier, (url) => check(url, 'user-token'));
  });

  it('sends only the verified user id to the list function', async () => {
    captured = [];
    const response = await listPost(baseUrl, 'user-token');
    assert.equal(response.status, 200);
    assert.equal(captured[0].payload['userId'], USER_ID);
  });

  it('answers 403 on an admin route for a non-admin token', async () => {
    const response = await fetch(`${baseUrl}/api/stats`, { headers: bearer('user-token') });
    assert.equal(response.status, 403);
  });

  it('never rate-limits under an empty key when the caller is anonymous', async () => {
    await withServer(
      fakeVerifier,
      async (url) => {
        captured = [];
        for (let attempt = 0; attempt < 3; attempt += 1) {
          assert.equal((await fetch(`${url}/api/me/export`)).status, 401);
        }
        assert.equal(captured.filter((c) => c.fn === 'api_export_my_data').length, 0);
        assert.equal((await fetch(`${url}/api/me/export`, { headers: bearer('user-token') })).status, 200);
      },
      { accountRateLimit: { limit: 1, windowMs: 60_000 } },
    );
  });
});
describe('terms reading routes', () => {
  const COMPETITION = '00000000-0000-4000-8000-000000000001';
  const FINDINGS = {
    endDate: '2099-12-31',
    drawDate: '2100-01-05',
    startDate: null,
    winnersCount: 2,
    minAge: 18,
    eligibility: null,
    purchaseRequired: null,
    accountRequired: null,
    entryRequirements: [],
    entryFrequency: null,
    prizeValue: null,
    promoter: null,
  };
  let calls: Captured[] = [];
  let prompts: string[] = [];
  const llm = {
    name: 'fake',
    chatModel: 'fake',
    embeddingModel: 'fake',
    health: async () => true,
    complete: async (request: { user: string }) => {
      prompts.push(request.user);
      return JSON.stringify(FINDINGS);
    },
    embed: async () => [],
  };
  async function call<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
    if (fn === 'api_auth_identity') {
      return fakeCall<T>(fn, payload);
    }
    calls.push({ fn, payload });
    if (fn === 'api_get_competition') {
      return {
        competition: { title: 'Win a car', promoter: 'Acme', termsUrl: 'https://acme.example/terms' },
      } as T;
    }
    return { filled: [] } as T;
  }
  async function withTermsServer(
    run: (url: string) => Promise<void>,
    extra: Partial<Parameters<typeof createApiServer>[0]> = {},
  ): Promise<void> {
    calls = [];
    prompts = [];
    const local = createApiServer({
      call,
      llm,
      auth: { verifier: fakeVerifier, adminEmails: ['admin@gmail.com'] },
      termsFetcher: async (url) => ({ finalUrl: url, contentType: 'text/html', text: '<p>Draw on 5 January</p>' }),
      log: () => undefined,
      ...extra,
    });
    await new Promise<void>((resolve) => local.listen(0, '127.0.0.1', resolve));
    const address = local.address();
    if (!address || typeof address === 'string') {
      throw new Error('API test server did not expose a port');
    }
    try {
      await run(`http://127.0.0.1:${address.port}`);
    } finally {
      await new Promise<void>((resolve, reject) => local.close((error) => (error ? reject(error) : resolve())));
    }
  }
  const readTermsRequest = (url: string, token: string | undefined, body: unknown) =>
    fetch(`${url}/api/review/read-terms`, { method: 'POST', headers: json(token), body: JSON.stringify(body) });
  const errorCode = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code;
  const writes = () => calls.filter((c) => c.fn !== 'api_get_competition');

  it('answers 401 anonymous and 403 non-admin without reading anything', async () => {
    await withTermsServer(async (url) => {
      assert.equal((await readTermsRequest(url, undefined, { competitionId: COMPETITION, text: 't' })).status, 401);
      assert.equal((await readTermsRequest(url, 'user-token', { competitionId: COMPETITION, text: 't' })).status, 403);
      assert.equal(calls.length, 0);
      assert.equal(prompts.length, 0);
    });
  });

  it('returns findings for an admin and issues no write call', async () => {
    await withTermsServer(async (url) => {
      const response = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { source: 'url', findings: FINDINGS });
      assert.deepEqual(writes(), []);
      assert.match(prompts[0], /Draw on 5 January/);
      assert.match(prompts[0], /title="Win a car" promoter="Acme"/);
    });
  });

  it('uses pasted text without fetching', async () => {
    await withTermsServer(
      async (url) => {
        const response = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, text: 'Pasted terms' });
        assert.equal(response.status, 200);
        assert.equal(((await response.json()) as { source: string }).source, 'text');
        assert.match(prompts[0], /Pasted terms/);
        assert.deepEqual(writes(), []);
      },
      {
        termsFetcher: async () => {
          throw new Error('should not fetch');
        },
      },
    );
  });

  it('prefers the termsUrl in the body over the stored one', async () => {
    const fetched: string[] = [];
    await withTermsServer(
      async (url) => {
        await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, termsUrl: 'https://acme.example/new' });
        assert.deepEqual(fetched, ['https://acme.example/new']);
      },
      {
        termsFetcher: async (target) => {
          fetched.push(target);
          return { finalUrl: target, contentType: 'text/plain', text: 'terms' };
        },
      },
    );
  });

  it('validates the request and the configuration', async () => {
    await withTermsServer(async (url) => {
      assert.equal((await readTermsRequest(url, 'admin-token', {})).status, 400);
      assert.equal((await readTermsRequest(url, 'admin-token', { competitionId: 'nope', text: 't' })).status, 400);
    });
    await withTermsServer(
      async (url) => {
        const response = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, text: 't' });
        assert.equal(response.status, 503);
        assert.equal(await errorCode(response), 'llm_unavailable');
      },
      { llm: undefined },
    );
    await withTermsServer(
      async (url) => {
        assert.equal((await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION })).status, 400);
      },
      {
        call: async <T>(fn: SqlFunction, payload: Record<string, unknown> = {}) =>
          fn === 'api_get_competition' ? ({ competition: { title: 'No terms' } } as T) : fakeCall<T>(fn, payload),
      },
    );
  });

  it('answers 404 for an unknown competition and 405 for the wrong method', async () => {
    await withTermsServer(
      async (url) => {
        assert.equal((await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, text: 't' })).status, 404);
        assert.equal((await fetch(`${url}/api/review/read-terms`, { headers: bearer('admin-token') })).status, 405);
      },
      { call: fakeCall },
    );
  });

  it('answers 429 with retry-after when rate limited, per user', async () => {
    await withTermsServer(
      async (url) => {
        const body = { competitionId: COMPETITION, text: 't' };
        assert.equal((await readTermsRequest(url, 'admin-token', body)).status, 200);
        const limited = await readTermsRequest(url, 'admin-token', body);
        assert.equal(limited.status, 429);
        assert.ok(Number(limited.headers.get('retry-after')) > 0);
        assert.equal(await errorCode(limited), 'rate_limited');
      },
      { termsRateLimit: { limit: 1, windowMs: 60_000 } },
    );
  });

  it('maps fetch failures: private target 400, PDF 422, network 502', async () => {
    await withTermsServer(
      async (url) => {
        const blocked = await readTermsRequest(url, 'admin-token', {
          competitionId: COMPETITION,
          termsUrl: 'http://127.0.0.1/secret',
        });
        assert.equal(blocked.status, 400);
        assert.equal(await errorCode(blocked), 'terms_url_blocked');
        const metadata = await readTermsRequest(url, 'admin-token', {
          competitionId: COMPETITION,
          termsUrl: 'http://169.254.169.254/latest/meta-data',
        });
        assert.equal(metadata.status, 400);
        assert.equal(prompts.length, 0);
      },
      { termsFetcher: undefined },
    );
    const failure = (kind: 'unsupported' | 'failed') => async () => {
      const { TermsFetchError } = await import('../src/safe-fetch');
      throw new TermsFetchError(kind, kind === 'unsupported' ? 'That is a PDF. Paste the text of the terms instead.' : 'down');
    };
    await withTermsServer(
      async (url) => {
        const pdf = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION });
        assert.equal(pdf.status, 422);
        assert.equal(await errorCode(pdf), 'terms_unsupported');
      },
      { termsFetcher: failure('unsupported') },
    );
    await withTermsServer(
      async (url) => {
        const down = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION });
        assert.equal(down.status, 502);
        assert.equal(await errorCode(down), 'terms_fetch_failed');
      },
      { termsFetcher: failure('failed') },
    );
  });

  describe('automatic enrichment during capture', () => {
    const captureReply = JSON.stringify({
      pageType: 'competition',
      reason: 'entry page',
      forum: null,
      competitions: [
        {
          title: 'Win a car',
          promoter: 'Acme',
          description: 'A car.',
          url: 'https://acme.example/win',
          endDate: null,
          labels: ['cars'],
          entryFrequency: null,
          prizeValue: null,
          prizeDescription: null,
          termsUrl: 'https://acme.example/terms',
          entryQuestions: [],
        },
      ],
    });
    const captureLlm = { ...llm, complete: async (request: { user: string }) => (request.user.includes('<terms>') ? JSON.stringify(FINDINGS) : captureReply) };
    const captureCall = (enrichmentFails: boolean) =>
      async function callFn<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
        if (fn === 'api_auth_identity') {
          return fakeCall<T>(fn, payload);
        }
        calls.push({ fn, payload });
        if (fn === 'api_ingest_competition') {
          return {
            competitionId: COMPETITION,
            decision: 'inserted',
            tier: null,
            similarity: null,
            channelAppended: false,
            competition: { title: 'Win a car', promoter: 'Acme', status: 'pending' },
          } as T;
        }
        if (fn === 'api_fill_competition_gaps' && enrichmentFails) {
          throw new Error('fill failed');
        }
        return { filled: ['endDate', 'drawDate', 'minAge'] } as T;
      };
    async function runCapture(url: string, request: Record<string, unknown> = {}) {
      const started = await fetch(`${url}/api/extension/capture`, {
        method: 'POST',
        headers: json(),
        body: JSON.stringify({ url: 'https://acme.example/win', title: 'Win a car', text: 'Win a car', ...request }),
      });
      const { jobId } = (await started.json()) as { jobId: string };
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const job = (await (await fetch(`${url}/api/extension/jobs/${jobId}`)).json()) as {
          status: string;
          result?: { captured: { status: string; filled: string[]; termsRead: boolean }[]; errors: string[]; warnings: string[] };
        };
        if (job.status !== 'running' && job.status !== 'queued') {
          return job;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('capture job did not finish');
    }

    it('warns when the page text was cut, whether the extension says so or the text is too long', async () => {
      await withTermsServer(
        async (url) => {
          const plain = await runCapture(url);
          assert.deepEqual(plain.result?.warnings, []);
          const flagged = await runCapture(url, { textTruncated: true });
          assert.match(flagged.result?.warnings.join(' ') ?? '', /longer than the 60,000 characters/);
          const long = await runCapture(url, { text: `Win a car. ${'x'.repeat(60_001)}` });
          assert.match(long.result?.warnings.join(' ') ?? '', /longer than the 60,000 characters/);
        },
        { call: captureCall(false), llm: captureLlm },
      );
    });
    it('reads the terms and fills gaps only through api_fill_competition_gaps', async () => {
      await withTermsServer(
        async (url) => {
          const job = await runCapture(url);
          assert.equal(job.status, 'succeeded');
          const item = job.result?.captured[0];
          assert.equal(item?.termsRead, true);
          assert.deepEqual(item?.filled, ['endDate', 'drawDate', 'minAge']);
          assert.equal(item?.status, 'pending');
          assert.deepEqual(calls.map((c) => c.fn), ['api_ingest_competition', 'api_fill_competition_gaps']);
          assert.deepEqual(calls[1].payload, { competitionId: COMPETITION, draft: FINDINGS });
        },
        { call: captureCall(false), llm: captureLlm },
      );
    });

    it('still returns the listing, with no error entry, when enrichment fails', async () => {
      await withTermsServer(
        async (url) => {
          const job = await runCapture(url);
          assert.equal(job.status, 'succeeded');
          assert.equal(job.result?.captured.length, 1);
          assert.equal(job.result?.captured[0].termsRead, false);
          assert.deepEqual(job.result?.errors, []);
        },
        { call: captureCall(true), llm: captureLlm },
      );
    });
  });
});

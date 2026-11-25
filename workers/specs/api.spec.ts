import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApiServer } from '../src/api';
import type { SqlFunction } from '../src/db';

interface Captured {
  fn: SqlFunction;
  payload: Record<string, unknown>;
}

let server: Server;
let baseUrl: string;
let captured: Captured[] = [];
let mode: 'ok' | 'db_down' | 'reject' = 'ok';

async function fakeCall<T>(fn: SqlFunction, payload: Record<string, unknown> = {}): Promise<T> {
  captured.push({ fn, payload });

  if (mode === 'db_down' && fn === 'api_dashboard_stats') {
    throw new Error('connection refused');
  }
  if (mode === 'reject') {
    throw Object.assign(new Error('Invalid tracking state: weird'), { code: '22023' });
  }
  if (fn === 'api_get_competition') {
    return null as T;
  }
  return { fn, payload } as T;
}

before(async () => {
  server = createApiServer({
    call: fakeCall,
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
      body: JSON.stringify({ userId: '00000000-0000-4000-8000-000000000001', category: 'gaming' }),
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
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: 'u', competitionId: 'c' }),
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
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ competitionId: 'nope' }),
    });
    assert.equal(bad.status, 400);
    assert.equal(captured.length, 0);
    const id = '00000000-0000-4000-8000-000000000099';
    const ok = await fetch(`${baseUrl}/api/review/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ competitionId: id }),
    });
    assert.equal(ok.status, 200);
    assert.equal(captured[0].fn, 'api_delete_competition');
    assert.equal(captured[0].payload['competitionId'], id);
  });
  it('rejects malformed JSON', async () => {
    const response = await fetch(`${baseUrl}/api/review/queue`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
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

    const wrongMethod = await fetch(`${baseUrl}/api/stats`, { method: 'POST' });
    assert.equal(wrongMethod.status, 405);
  });

  it('maps database validation errors to 400 responses', async () => {
    mode = 'reject';
    try {
      const response = await fetch(`${baseUrl}/api/tracking`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: 'u', competitionId: 'c', state: 'strange' }),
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
    const allowed = await fetch(`${baseUrl}/api/stats`, { headers: { origin: 'http://localhost:4200' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:4200');

    const denied = await fetch(`${baseUrl}/api/stats`, { headers: { origin: 'https://evil.example' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);

    const preflight = await fetch(`${baseUrl}/api/stats`, {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:4200' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://localhost:4200');
  });
});

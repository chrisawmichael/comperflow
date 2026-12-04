import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IngestClientError, createIngestClient } from '../src/ingest-client';
import { ApiHttpError } from '../src/http-kit';
import { createReadClient } from '../src/read-client';

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

function stub(status: number, body: unknown = {}): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    seen.push({
      url,
      headers: init.headers as Record<string, string>,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetch: fakeFetch, seen };
}

const payload = { source: 'extension', draft: { title: 't' }, embedding: null } as never;

describe('ingest client', () => {
  it('sends the service key and no idempotency key', async () => {
    const { fetch: f, seen } = stub(200, { decision: 'inserted' });
    const client = createIngestClient({ baseUrl: 'http://ingest.test/', serviceKey: 'secret', fetch: f });
    assert.deepEqual(await client.postDraft(payload), { decision: 'inserted' });
    assert.equal(seen[0].url, 'http://ingest.test/api/ingest/drafts');
    assert.equal(seen[0].headers['x-service-key'], 'secret');
    assert.equal(seen[0].headers['idempotency-key'], undefined);
    assert.deepEqual(seen[0].body, payload);
  });

  it('posts gap fills to their own route', async () => {
    const { fetch: f, seen } = stub(200, { filled: ['endDate'] });
    const client = createIngestClient({ baseUrl: 'http://ingest.test', serviceKey: 'secret', fetch: f });
    assert.deepEqual(await client.fillGaps({ competitionId: 'c', draft: {} }), { filled: ['endDate'] });
    assert.deepEqual(seen.map((entry) => entry.url), [
      'http://ingest.test/api/ingest/gaps',
    ]);
  });

  it('posts capture reports and clears to their own routes', async () => {
    const { fetch: f, seen } = stub(200, { ok: true });
    const client = createIngestClient({ baseUrl: 'http://ingest.test', serviceKey: 'secret', fetch: f });
    const event = { id: 'i', pageUrl: 'u', status: 'pending' } as never;
    await client.reportCapture(event);
    await client.clearCapture('i');
    assert.deepEqual(seen.map((entry) => entry.url), [
      'http://ingest.test/api/ingest/captures',
      'http://ingest.test/api/ingest/captures/clear',
    ]);
    assert.equal(seen[0].headers['x-service-key'], 'secret');
    assert.deepEqual(seen[0].body, event);
    assert.deepEqual(seen[1].body, { id: 'i' });
    const down = createIngestClient({ baseUrl: 'http://x.test', fetch: stub(503).fetch });
    await assert.rejects(down.reportCapture(event), (error: unknown) => error instanceof IngestClientError && error.retryable);
    await assert.rejects(down.clearCapture('i'), (error: unknown) => error instanceof IngestClientError && error.retryable);
  });
  it('marks 5xx, 401, 403, 408, 429 and network errors retryable', async () => {
    for (const status of [500, 503, 401, 403, 408, 429]) {
      const client = createIngestClient({ baseUrl: 'http://x.test', fetch: stub(status, { error: { code: 'c', message: 'm' } }).fetch });
      await assert.rejects(client.postDraft(payload), (error: unknown) => {
        assert.ok(error instanceof IngestClientError);
        assert.equal(error.status, status);
        assert.equal(error.retryable, true);
        return true;
      });
    }
    const down = createIngestClient({
      baseUrl: 'http://x.test',
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    await assert.rejects(down.postDraft(payload), (error: unknown) => {
      assert.ok(error instanceof IngestClientError);
      assert.equal(error.status, 0);
      assert.equal(error.retryable, true);
      return true;
    });
  });

  it('marks 400, 409, 413 and 422 permanent and keeps the server message', async () => {
    for (const status of [400, 409, 413, 422]) {
      const client = createIngestClient({
        baseUrl: 'http://x.test',
        fetch: stub(status, { error: { code: 'invalid_request', message: 'bad draft' } }).fetch,
      });
      await assert.rejects(client.postDraft(payload), (error: unknown) => {
        assert.ok(error instanceof IngestClientError);
        assert.equal(error.retryable, false);
        assert.equal(error.message, 'bad draft');
        assert.equal(error.code, 'invalid_request');
        return true;
      });
    }
  });
});

describe('read client', () => {
  it('returns null for an unknown competition and the body otherwise', async () => {
    const missing = createReadClient({ baseUrl: 'http://read.test', fetch: stub(404).fetch });
    assert.equal(await missing.getCompetition('id'), null);
    const found = createReadClient({ baseUrl: 'http://read.test', fetch: stub(200, { competition: { title: 'T' } }).fetch });
    assert.deepEqual(await found.getCompetition('id'), { competition: { title: 'T' } });
  });

  it('forwards the bearer token to /api/me and maps failures', async () => {
    const ok = stub(200, { id: 'u', email: 'a@b.c', isAdmin: true });
    const client = createReadClient({ baseUrl: 'http://read.test', fetch: ok.fetch });
    assert.deepEqual(await client.me('Bearer t'), { id: 'u', email: 'a@b.c', isAdmin: true });
    assert.equal(ok.seen[0].url, 'http://read.test/api/me');
    assert.equal(ok.seen[0].headers['authorization'], 'Bearer t');
    const status = async (code: number) => {
      try {
        await createReadClient({ baseUrl: 'http://read.test', fetch: stub(code).fetch }).me('Bearer t');
        return 200;
      } catch (error) {
        return (error as ApiHttpError).status;
      }
    };
    assert.equal(await status(401), 401);
    assert.equal(await status(403), 403);
    assert.equal(await status(500), 503);
    await assert.rejects(client.me(undefined), (error: unknown) => (error as ApiHttpError).status === 401);
  });
});

import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { describe, it } from 'node:test';
import { createCaptureApiServer, type CaptureApiServerOptions } from '../src/capture-api';
import { ApiHttpError } from '../src/http-kit';
import { IngestClientError, createIngestClient, type IngestClient } from '../src/ingest-client';
import { createOutbox } from '../src/outbox';
import { createOutboxSubmitter } from '../src/outbox-flusher';
import type { ReadClient } from '../src/read-client';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const COMPETITION = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000bb';
const USER_ID = '00000000-0000-4000-8000-0000000000aa';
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

let prompts: string[] = [];
const llm = {
  name: 'fake',
  chatModel: 'fake',
  embeddingModel: 'fake',
  health: async () => true,
  complete: async (request: { user: string }) => {
    prompts.push(request.user);
    return request.user.includes('<terms>') ? JSON.stringify(FINDINGS) : captureReply;
  },
  embed: async () => [],
};

const inserted = {
  competitionId: COMPETITION,
  decision: 'inserted',
  tier: null,
  similarity: null,
  channelAppended: false,
  competition: { title: 'Win a car', promoter: 'Acme', status: 'pending' },
};

let ingestCalls: string[] = [];
const ingestStub = (fillFails = false): IngestClient => ({
  postDraft: async () => inserted as never,
  reportCapture: async () => ({}),
  clearCapture: async () => ({}),
  fillGaps: async (payload) => {
    ingestCalls.push(`gaps:${JSON.stringify(payload.draft)}`);
    if (fillFails) {
      throw new Error('fill failed');
    }
    return { filled: ['endDate', 'drawDate', 'minAge'] };
  },
});

let competitionDetail: unknown = {
  competition: { title: 'Win a car', promoter: 'Acme', termsUrl: 'https://acme.example/terms' },
};
const readerStub: ReadClient = {
  getCompetition: async () => competitionDetail as never,
  me: async (authorization) => {
    if (!authorization) {
      throw new ApiHttpError(401, 'unauthorized', 'Sign in to continue');
    }
    if (authorization === 'Bearer admin-token') {
      return { id: ADMIN_ID, email: 'admin@gmail.com', isAdmin: true };
    }
    if (authorization === 'Bearer user-token') {
      return { id: USER_ID, email: 'user@example.com', isAdmin: false };
    }
    throw new ApiHttpError(401, 'unauthorized', 'Invalid or expired token');
  },
};

const submitterStub = (behaviour: () => Promise<unknown> = async () => inserted) => ({
  submit: async () => (await behaviour()) as never,
  counts: async () => ({ pending: 0, dead: 0 }),
});

async function withServer(
  run: (url: string) => Promise<void>,
  extra: Partial<CaptureApiServerOptions> = {},
): Promise<void> {
  prompts = [];
  ingestCalls = [];
  const local = createCaptureApiServer({
    ingest: ingestStub(),
    reader: readerStub,
    submitter: submitterStub(),
    llm,
    termsFetcher: async (url) => ({ finalUrl: url, contentType: 'text/html', text: '<p>Draw on 5 January</p>' }),
    log: () => undefined,
    ...extra,
  });
  await listenAndRun(local, run);
}

async function listenAndRun(local: Server, run: (url: string) => Promise<void>): Promise<void> {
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

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });
const json = (token?: string): Record<string, string> => ({
  'content-type': 'application/json',
  ...(token ? bearer(token) : {}),
});
const readTermsRequest = (url: string, token: string | undefined, body: unknown) =>
  fetch(`${url}/api/review/read-terms`, { method: 'POST', headers: json(token), body: JSON.stringify(body) });
const errorCode = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code;

/** The capture route answers with the finished capture itself, not a job to poll. */
interface CaptureView {
  captured: { status: string; decision: string; competitionId: string | null; filled: string[]; termsRead: boolean }[];
  errors: string[];
  warnings: string[];
}

async function runCapture(url: string, request: Record<string, unknown> = {}): Promise<CaptureView> {
  const response = await fetch(`${url}/api/extension/capture`, {
    method: 'POST',
    headers: json(),
    body: JSON.stringify({ url: 'https://acme.example/win', title: 'Win a car', text: 'Win a car', ...request }),
  });
  assert.equal(response.status, 200);
  return (await response.json()) as CaptureView;
}

describe('capture-api surface', () => {
  it('takes no database caller and answers 404 for routes it does not own', async () => {
    const options = {
      ingest: ingestStub(),
      reader: readerStub,
      submitter: submitterStub(),
      log: () => undefined,
    } satisfies CaptureApiServerOptions;
    assert.equal('call' in options, false);
    await withServer(async (url) => {
      for (const path of ['/api/competitions/list', '/api/tracking', '/api/review/action', '/api/ingest/drafts', '/api/stats']) {
        const response = await fetch(`${url}${path}`, { method: 'POST', headers: json('admin-token'), body: '{}' });
        assert.equal(response.status, 404, path);
      }
      assert.equal((await fetch(`${url}/api/competitions/list`)).status, 404);
    });
  });

  it('reports health and outbox depth, and answers 405 for a wrong method', async () => {
    await withServer(
      async (url) => {
        const health = await fetch(`${url}/api/health`);
        assert.deepEqual(await health.json(), { status: 'ok', outbox: { pending: 3, dead: 1 } });
        const outbox = await fetch(`${url}/api/extension/outbox`);
        assert.deepEqual(await outbox.json(), { pending: 3, dead: 1 });
        assert.equal((await fetch(`${url}/api/extension/capture`)).status, 405);
        assert.equal((await fetch(`${url}/api/extension/jobs/missing`)).status, 404);
        const jobWrongMethod = await fetch(`${url}/api/extension/jobs/missing`, { method: 'POST', body: '{}' });
        assert.equal(jobWrongMethod.status, 405);
        const unknown = await fetch(`${url}/api/nope`);
        assert.equal(unknown.status, 404);
        assert.equal(((await unknown.json()) as { error: { message: string } }).error.message, 'No route for GET /api/nope');
        const options = await fetch(`${url}/api/extension/capture`, {
          method: 'OPTIONS',
          headers: { origin: 'chrome-extension://abc' },
        });
        assert.equal(options.status, 204);
        assert.equal(options.headers.get('access-control-allow-origin'), 'chrome-extension://abc');
      },
      { submitter: { ...submitterStub(), counts: async () => ({ pending: 3, dead: 1 }) } },
    );
  });

  it('reflects extension origins and configured origins only', async () => {
    await withServer(
      async (url) => {
        const extension = await fetch(`${url}/api/health`, { headers: { origin: 'chrome-extension://abc' } });
        assert.equal(extension.headers.get('access-control-allow-origin'), 'chrome-extension://abc');
        const allowed = await fetch(`${url}/api/health`, { headers: { origin: 'http://localhost:4200' } });
        assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:4200');
        const other = await fetch(`${url}/api/health`, { headers: { origin: 'https://evil.example' } });
        assert.equal(other.headers.get('access-control-allow-origin'), null);
      },
      { allowedOrigins: ['http://localhost:4200'] },
    );
  });

  it('answers 503 llm_unavailable on extension routes without a model', async () => {
    await withServer(
      async (url) => {
        const capture = await fetch(`${url}/api/extension/capture`, {
          method: 'POST',
          headers: json(),
          body: JSON.stringify({ url: 'https://example.com', title: 't', text: 'x' }),
        });
        assert.equal(capture.status, 503);
        assert.equal(await errorCode(capture), 'llm_unavailable');
        const enter = await fetch(`${url}/api/extension/enter`, {
          method: 'POST',
          headers: json(),
          body: JSON.stringify({ url: 'https://example.com' }),
        });
        assert.equal(enter.status, 503);
      },
      { llm: undefined },
    );
  });
});

describe('capture-api read-terms', () => {
  const writes = () => ingestCalls;

  it('answers 401 anonymous and 403 non-admin without reading anything', async () => {
    await withServer(async (url) => {
      assert.equal((await readTermsRequest(url, undefined, { competitionId: COMPETITION, text: 't' })).status, 401);
      assert.equal((await readTermsRequest(url, 'bogus', { competitionId: COMPETITION, text: 't' })).status, 401);
      assert.equal((await readTermsRequest(url, 'user-token', { competitionId: COMPETITION, text: 't' })).status, 403);
      assert.equal(prompts.length, 0);
    });
  });

  it('returns findings for an admin and issues no write call', async () => {
    await withServer(async (url) => {
      const response = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { source: 'url', findings: FINDINGS });
      assert.deepEqual(writes(), []);
      assert.match(prompts[0], /Draw on 5 January/);
      assert.match(prompts[0], /title="Win a car" promoter="Acme"/);
    });
  });

  it('answers 503 when read-api cannot confirm the caller', async () => {
    await withServer(
      async (url) => {
        const response = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, text: 't' });
        assert.equal(response.status, 503);
        assert.equal(await errorCode(response), 'auth_unavailable');
      },
      {
        reader: {
          ...readerStub,
          me: async () => {
            throw new ApiHttpError(503, 'auth_unavailable', 'Authentication service unavailable');
          },
        },
      },
    );
  });

  it('uses pasted text without fetching', async () => {
    await withServer(
      async (url) => {
        const response = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, text: 'Pasted terms' });
        assert.equal(response.status, 200);
        assert.equal(((await response.json()) as { source: string }).source, 'text');
        assert.match(prompts[0], /Pasted terms/);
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
    await withServer(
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
    await withServer(async (url) => {
      assert.equal((await readTermsRequest(url, 'admin-token', {})).status, 400);
      assert.equal((await readTermsRequest(url, 'admin-token', { competitionId: 'nope', text: 't' })).status, 400);
    });
    await withServer(
      async (url) => {
        const response = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, text: 't' });
        assert.equal(response.status, 503);
        assert.equal(await errorCode(response), 'llm_unavailable');
      },
      { llm: undefined },
    );
    competitionDetail = { competition: { title: 'No terms' } };
    try {
      await withServer(async (url) => {
        assert.equal((await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION })).status, 400);
      });
    } finally {
      competitionDetail = { competition: { title: 'Win a car', promoter: 'Acme', termsUrl: 'https://acme.example/terms' } };
    }
  });

  it('answers 404 for an unknown competition and 405 for the wrong method', async () => {
    await withServer(
      async (url) => {
        assert.equal((await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION, text: 't' })).status, 404);
        assert.equal((await fetch(`${url}/api/review/read-terms`, { headers: bearer('admin-token') })).status, 405);
      },
      { reader: { ...readerStub, getCompetition: async () => null } },
    );
  });

  it('answers 429 with retry-after when rate limited, per user', async () => {
    await withServer(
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
    await withServer(
      async (url) => {
        const blocked = await readTermsRequest(url, 'admin-token', {
          competitionId: COMPETITION,
          termsUrl: 'http://127.0.0.1/secret',
        });
        assert.equal(blocked.status, 400);
        assert.equal(await errorCode(blocked), 'terms_url_blocked');
        assert.equal(prompts.length, 0);
      },
      { termsFetcher: undefined },
    );
    const failure = (kind: 'unsupported' | 'failed') => async () => {
      const { TermsFetchError } = await import('../src/safe-fetch');
      throw new TermsFetchError(kind, kind === 'unsupported' ? 'That is a PDF. Paste the text of the terms instead.' : 'down');
    };
    await withServer(
      async (url) => {
        const pdf = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION });
        assert.equal(pdf.status, 422);
        assert.equal(await errorCode(pdf), 'terms_unsupported');
      },
      { termsFetcher: failure('unsupported') },
    );
    await withServer(
      async (url) => {
        const down = await readTermsRequest(url, 'admin-token', { competitionId: COMPETITION });
        assert.equal(down.status, 502);
        assert.equal(await errorCode(down), 'terms_fetch_failed');
      },
      { termsFetcher: failure('failed') },
    );
  });
});

describe('capture-api capture', () => {
  it('warns when the page text was cut, whether the extension says so or the text is too long', async () => {
    await withServer(async (url) => {
      const plain = await runCapture(url);
      assert.deepEqual(plain.warnings, []);
      const flagged = await runCapture(url, { textTruncated: true });
      assert.match(flagged.warnings.join(' '), /longer than the 60,000 characters/);
      const long = await runCapture(url, { text: `Win a car. ${'x'.repeat(60_001)}` });
      assert.match(long.warnings.join(' '), /longer than the 60,000 characters/);
    });
  });

  it('reads the terms and fills gaps through ingest-api only', async () => {
    await withServer(async (url) => {
      const result = await runCapture(url);
      const item = result.captured[0];
      assert.equal(item?.termsRead, true);
      assert.deepEqual(item?.filled, ['endDate', 'drawDate', 'minAge']);
      assert.equal(item?.status, 'pending');
      assert.deepEqual(ingestCalls, [`gaps:${JSON.stringify(FINDINGS)}`]);
    });
  });

  it('still returns the listing, with no error entry, when enrichment fails', async () => {
    await withServer(
      async (url) => {
        const result = await runCapture(url);
        assert.equal(result.captured.length, 1);
        assert.equal(result.captured[0].termsRead, false);
        assert.deepEqual(result.errors, []);
      },
      { ingest: ingestStub(true) },
    );
  });

  it('sends the service key and no idempotency key to ingest-api, and nothing client-side', async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const fakeFetch = (async (target: string, init: RequestInit) => {
      seen.push({
        url: target,
        headers: init.headers as Record<string, string>,
        body: JSON.parse(init.body as string),
      });
      return new Response(JSON.stringify(inserted), { status: 200 });
    }) as unknown as typeof fetch;
    const dir = await mkdtemp(join(tmpdir(), 'capture-api-spec-'));
    try {
      const client = createIngestClient({ baseUrl: 'http://ingest.test', serviceKey: 'secret', fetch: fakeFetch });
      const submitter = createOutboxSubmitter({ outbox: createOutbox({ dir }), client });
      await withServer(
        async (url) => {
          const result = await runCapture(url, { status: 'live', competitionStatus: 'live' });
          assert.equal(result.captured.length, 1);
        },
        { ingest: client, submitter },
      );
      const draftPost = seen.find((entry) => entry.url.endsWith('/api/ingest/drafts'));
      assert.ok(draftPost);
      assert.equal(draftPost.headers['x-service-key'], 'secret');
      assert.equal(draftPost.headers['idempotency-key'], undefined);
      assert.deepEqual(Object.keys(draftPost.body).sort(), ['draft', 'embedding', 'source']);
      assert.equal('status' in draftPost.body, false);
      assert.deepEqual(await readdir(dir), []);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('answers with a queued item and a file in the outbox while ingest-api is down', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'capture-api-spec-'));
    try {
      const down = createIngestClient({
        baseUrl: 'http://ingest.test',
        serviceKey: 'secret',
        fetch: (async () => {
          throw new TypeError('fetch failed');
        }) as unknown as typeof fetch,
      });
      const submitter = createOutboxSubmitter({ outbox: createOutbox({ dir }), client: down });
      await withServer(
        async (url) => {
          const result = await runCapture(url);
          assert.equal(result.captured[0].decision, 'queued');
          assert.equal(result.captured[0].competitionId, null);
          assert.deepEqual(result.errors, []);
          assert.deepEqual(await (await fetch(`${url}/api/extension/outbox`)).json(), { pending: 1, dead: 0 });
        },
        { ingest: down, submitter },
      );
      assert.equal((await readdir(dir)).length, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports a permanent rejection as an error in the answer', async () => {
    await withServer(
      async (url) => {
        const result = await runCapture(url);
        assert.equal(result.captured.length, 0);
        assert.match(result.errors[0], /bad draft/);
      },
      {
        submitter: submitterStub(async () => {
          throw new IngestClientError(422, 'bad draft', false);
        }),
      },
    );
  });
});

describe('capture-api capture queue', () => {
  /** An LLM that records how many calls are in flight at once. */
  const slowLlm = (counter: { running: number; peak: number }) => ({
    ...llm,
    complete: async (request: { user: string }) => {
      counter.running += 1;
      counter.peak = Math.max(counter.peak, counter.running);
      try {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return request.user.includes('<terms>') ? JSON.stringify(FINDINGS) : captureReply;
      } finally {
        counter.running -= 1;
      }
    },
  });

  it('queues a burst, runs one capture at a time, and still answers every request', async () => {
    const counter = { running: 0, peak: 0 };
    const logs: string[] = [];
    await withServer(
      async (url) => {
        const answers = await Promise.all([runCapture(url), runCapture(url), runCapture(url)]);
        for (const answer of answers) {
          assert.equal(answer.captured.length, 1);
          assert.deepEqual(answer.errors, []);
        }
      },
      { llm: slowLlm(counter) as never, log: (message) => logs.push(message) },
    );
    assert.equal(counter.peak, 1, 'only one capture may reach the model at a time');
    const queueLogs = logs.filter((line) => line.startsWith('[Queue]'));
    assert.equal(queueLogs.filter((line) => line.includes('Enqueued')).length, 3);
    assert.equal(queueLogs.filter((line) => line.includes('Started')).length, 3);
    assert.equal(queueLogs.filter((line) => line.includes('Finished')).length, 3);
    // The last capture waited behind the other two, so its enqueue line shows a queue.
    assert.ok(queueLogs.some((line) => /waiting: [23]\)/.test(line)), queueLogs.join('\n'));
  });

  it('runs captures together when LLM_CONCURRENCY allows more than one', async () => {
    const counter = { running: 0, peak: 0 };
    await withServer(
      async (url) => {
        await Promise.all([runCapture(url), runCapture(url)]);
      },
      { llm: slowLlm(counter) as never, llmConcurrency: 2 },
    );
    assert.equal(counter.peak, 2);
  });
});

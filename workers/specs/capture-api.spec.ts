import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createCaptureApiServer, type CaptureApiServerOptions } from '../src/capture-api';
import { ApiHttpError } from '../src/http-kit';
import type { IngestClient } from '../src/ingest-client';
import { capturePage } from '../src/capture';
import { createSpool, type Spool, type SpoolPage, type SpoolRecord } from '../src/spool';
import { createSpoolWorker, type CaptureReporter } from '../src/spool-worker';
import type { CaptureReportEvent } from '@comperflow/shared-models';
import type { ReadClient } from '../src/read-client';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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

let spoolDir = '';
let spool: Spool;
let reported: CaptureReportEvent[] = [];
let cleared: string[] = [];
let clearDelivered = true;
const reporterStub: CaptureReporter = {
  report: async (event) => {
    reported.push(event);
  },
  clear: async (id) => {
    cleared.push(id);
    return clearDelivered;
  },
};
beforeEach(async () => {
  spoolDir = await mkdtemp(join(tmpdir(), 'capture-api-spool-'));
  spool = createSpool({ dir: spoolDir });
  reported = [];
  cleared = [];
  clearDelivered = true;
});
afterEach(() => rm(spoolDir, { recursive: true, force: true }));
async function withServer(
  run: (url: string) => Promise<void>,
  extra: Partial<CaptureApiServerOptions> = {},
): Promise<void> {
  prompts = [];
  ingestCalls = [];
  const local = createCaptureApiServer({
    ingest: ingestStub(),
    spool,
    reporter: reporterStub,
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

const postCapture = (url: string, request: Record<string, unknown> = {}) =>
  fetch(`${url}/api/extension/capture`, {
    method: 'POST',
    headers: json(),
    body: JSON.stringify({ url: 'https://forum.example/thread/1', title: 'Win a car', text: 'Win a car', ...request }),
  });
const pendingFiles = async (): Promise<string[]> => (await readdir(join(spoolDir, 'pending'))).sort();
describe('capture-api surface', () => {
  it('takes no database caller and answers 404 for routes it does not own', async () => {
    const options = {
      ingest: ingestStub(),
      spool: createSpool({ dir: '/nonexistent' }),
      reporter: reporterStub,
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

  it('reports health with outbox depth and spool counts, and answers 405 for a wrong method', async () => {
    await withServer(
      async (url) => {
        const health = await fetch(`${url}/api/health`);
        assert.deepEqual(await health.json(), {
          status: 'ok',
          outbox: { pending: 3, dead: 1 },
          spool: { pending: 0, processing: 0, done: 0, failed: 0 },
        });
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

  it('accepts a capture without a model but answers 503 llm_unavailable for the enter route', async () => {
    await withServer(
      async (url) => {
        const capture = await postCapture(url, { url: 'https://example.com', title: 't', text: 'x' });
        assert.equal(capture.status, 202);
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
  it('answers 202, writes one file to pending/ and reports it, without calling the model', async () => {
    await withServer(async (url) => {
      const response = await postCapture(url, { html: '<p>ignored</p>', framesUnread: 99, title: 'T'.repeat(400) });
      assert.equal(response.status, 202);
      const body = (await response.json()) as { captureId: string; status: string };
      assert.equal(body.status, 'received');
      const files = await pendingFiles();
      assert.equal(files.length, 1);
      assert.ok(files[0].includes(body.captureId));
      const stored = JSON.parse(await readFile(join(spoolDir, 'pending', files[0]), 'utf8')) as SpoolRecord;
      assert.equal(stored.page.url, 'https://forum.example/thread/1');
      assert.equal(stored.page.title.length, 300);
      assert.equal(stored.page.framesUnread, 50);
      assert.equal('html' in stored.page, false);
      assert.equal(prompts.length, 0);
      assert.equal(reported.length, 1);
      assert.equal(reported[0].id, body.captureId);
      assert.equal(reported[0].status, 'pending');
      assert.equal(reported[0].pageUrl, 'https://forum.example/thread/1');
    });
  });

  it('keeps validation as before: 400 invalid_request, 413 for an oversized body', async () => {
    await withServer(async (url) => {
      for (const request of [{ url: undefined }, { title: undefined }, { text: '   ' }]) {
        const response = await postCapture(url, request);
        assert.equal(response.status, 400);
        assert.equal(await errorCode(response), 'invalid_request');
      }
      const big = await postCapture(url, { text: 'x'.repeat(2_000_100) });
      assert.equal(big.status, 413);
      assert.equal((await spool.counts()).pending, 0);
    });
  });

  it('flags text over the limit as truncated and cuts it', async () => {
    await withServer(async (url) => {
      await postCapture(url, { text: `Win a car. ${'x'.repeat(60_001)}` });
      const [name] = await pendingFiles();
      const stored = JSON.parse(await readFile(join(spoolDir, 'pending', name), 'utf8')) as SpoolRecord;
      assert.equal(stored.page.text.length, 60_000);
      assert.equal(stored.page.textTruncated, true);
    });
  });

  it('clears the report of a pending capture the new one replaces', async () => {
    await withServer(async (url) => {
      const first = (await (await postCapture(url)).json()) as { captureId: string };
      await postCapture(url, { text: 'newer text' });
      assert.deepEqual(cleared, [first.captureId]);
      assert.equal((await pendingFiles()).length, 1);
    });
  });

  it('answers 500 internal_error when the page cannot be saved', async () => {
    const blocked = join(spoolDir, 'not-a-dir');
    await writeFile(blocked, 'file');
    await withServer(
      async (url) => {
        const response = await postCapture(url);
        assert.equal(response.status, 500);
        const error = ((await response.json()) as { error: { code: string; message: string } }).error;
        assert.equal(error.code, 'internal_error');
        assert.equal(error.message, 'Could not save the page');
      },
      { spool: createSpool({ dir: join(blocked, 'spool') }) },
    );
  });

  it('is analysed later by the worker: both URLs and the page text reach the report', async () => {
    await withServer(async (url) => {
      await postCapture(url, { text: 'Win a car at https://acme.example/win' });
      // A forum thread: the listing's own entry link differs from the thread the capture came from.
      const forumLlm = {
        ...llm,
        complete: async () =>
          JSON.stringify({ ...JSON.parse(captureReply), pageType: 'forum', forum: { name: 'Comp Forum', slug: 'comp-forum' } }),
      };
      const worker = createSpoolWorker({
        spool,
        reporter: reporterStub,
        concurrency: 1,
        maxAttempts: 1,
        process: (page: SpoolPage) =>
          capturePage(page, { llm: forumLlm, ingest: async () => inserted as never, onWarning: () => undefined }),
      });
      await worker.tick();
      await worker.idle();
      const done = reported.at(-1);
      assert.equal(done?.status, 'done');
      assert.equal(done?.pageUrl, 'https://forum.example/thread/1');
      assert.equal(done?.entryUrl, 'https://acme.example/win');
      assert.equal(done?.competitions[0]?.url, 'https://acme.example/win');
    });
  });
});

describe('capture-api retry and clear', () => {
  async function failedCapture(): Promise<string> {
    const { id } = await spool.submit({
      url: 'https://forum.example/thread/2',
      title: 'Thread',
      text: 'page text',
      textTruncated: false,
      framesUnread: 0,
      capturedAt: '2026-01-01T00:00:00.000Z',
    });
    const [name] = await spool.listPending(Date.now() + 1000);
    await spool.claim(name);
    const record = (await spool.read('processing', name)) as SpoolRecord;
    await spool.fail(name, { ...record, status: 'failed', attempts: 3, error: 'boom' });
    return id;
  }
  const action = (url: string, path: string, token: string | undefined, body: unknown) =>
    fetch(`${url}/api/review/${path}`, { method: 'POST', headers: json(token), body: JSON.stringify(body) });

  for (const path of ['capture-retry', 'capture-clear']) {
    it(`${path}: 401 anonymous, 403 non-admin, 400 bad id, 404 unknown`, async () => {
      await withServer(async (url) => {
        const id = '00000000-0000-4000-8000-0000000000cc';
        assert.equal((await action(url, path, undefined, { captureId: id })).status, 401);
        assert.equal((await action(url, path, 'user-token', { captureId: id })).status, 403);
        assert.equal((await action(url, path, 'admin-token', { captureId: 'nope' })).status, 400);
        assert.equal((await action(url, path, 'admin-token', { captureId: id })).status, 404);
        assert.equal((await fetch(`${url}/api/review/${path}`, { headers: bearer('admin-token') })).status, 405);
      });
    });
  }

  it('retry moves the failed file to pending/ and reports pending', async () => {
    const id = await failedCapture();
    await withServer(async (url) => {
      const response = await action(url, 'capture-retry', 'admin-token', { captureId: id });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { captureId: id, status: 'pending' });
      assert.equal((await pendingFiles()).length, 1);
      assert.deepEqual(await readdir(join(spoolDir, 'failed')), []);
      assert.equal(reported.at(-1)?.status, 'pending');
      assert.equal(reported.at(-1)?.attempts, 0);
    });
  });

  it('clear deletes the failed file and the report row', async () => {
    const id = await failedCapture();
    await withServer(async (url) => {
      const response = await action(url, 'capture-clear', 'admin-token', { captureId: id });
      assert.equal(response.status, 200);
      assert.deepEqual(await readdir(join(spoolDir, 'failed')), []);
      assert.deepEqual(cleared, [id]);
    });
  });
  it('clear keeps the failed file and answers 502 when the report row cannot be removed', async () => {
    const id = await failedCapture();
    clearDelivered = false;
    await withServer(async (url) => {
      const response = await action(url, 'capture-clear', 'admin-token', { captureId: id });
      assert.equal(response.status, 502);
      assert.equal((await readdir(join(spoolDir, 'failed'))).length, 1);
    });
  });
});

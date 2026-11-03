import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { RawCompetitionPost } from '@comp-pulse/shared-models';
import { OllamaClient } from '../src/ollama';

interface CapturedRequest {
  readonly path: string;
  readonly body: Record<string, unknown>;
}

let server: Server;
let host: string;
let requests: CapturedRequest[] = [];
let embedDimensions = 768;
let chatContent = JSON.stringify({
  title: 'Win a £500 voucher',
  promoter: 'Mock Promoter',
  description: 'A mock competition.',
  url: 'https://mock.example/win',
  endDate: '2027-05-01',
  category: 'vouchers',
  entryFrequency: 'one-off',
  prizeValue: 500,
  prizeDescription: '£500 voucher',
  entryQuestion: null,
  entryAnswer: null,
});

const post: RawCompetitionPost = {
  sourceId: 'ollama-spec',
  source: 'mock',
  url: 'https://mock.example/win',
  title: 'Mock competition',
  body: 'Win a £500 voucher.',
};

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

before(async () => {
  server = createServer((req, res) => {
    void (async () => {
      const url = req.url ?? '/';
      const body = await readBody(req);
      requests.push({ path: url, body });

      res.setHeader('content-type', 'application/json');
      if (url === '/api/tags') {
        res.end(JSON.stringify({ models: [] }));
        return;
      }
      if (url === '/api/embed') {
        res.end(JSON.stringify({ embeddings: [new Array(embedDimensions).fill(0.25)] }));
        return;
      }
      if (url === '/api/chat') {
        res.end(JSON.stringify({ message: { content: chatContent } }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'not found' }));
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Mock server did not expose a port');
  }
  host = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

describe('OllamaClient', () => {
  it('reports health from /api/tags', async () => {
    const client = new OllamaClient({ host });
    assert.equal(await client.health(), true);
    assert.equal(requests[0].path, '/api/tags');
  });

  it('requests 768-dimension embeddings for the configured model', async () => {
    requests = [];
    embedDimensions = 768;
    const client = new OllamaClient({ host, embeddingModel: 'nomic-embed-text' });
    const vector = await client.embed('acme win a car');

    assert.equal(vector.length, 768);
    assert.equal(requests[0].path, '/api/embed');
    assert.equal(requests[0].body['model'], 'nomic-embed-text');
    assert.equal(requests[0].body['input'], 'acme win a car');
  });

  it('rejects embeddings with the wrong dimension count', async () => {
    embedDimensions = 512;
    const client = new OllamaClient({ host });
    await assert.rejects(client.embed('acme'), /768-dimension embedding, received 512/);
  });

  it('extracts a validated draft from a chat response', async () => {
    requests = [];
    const client = new OllamaClient({ host, chatModel: 'qwen2.5:72b-64k' });
    const draft = await client.extract(post);

    assert.equal(draft.title, 'Win a £500 voucher');
    assert.equal(draft.promoter, 'Mock Promoter');
    assert.equal(draft.prizeValue, 500);
    assert.equal(draft.endDate, '2027-05-01');

    const request = requests[0];
    assert.equal(request.path, '/api/chat');
    assert.equal(request.body['model'], 'qwen2.5:72b-64k');
    assert.equal(request.body['format'], 'json');
    assert.equal(request.body['stream'], false);
  });

  it('surfaces transport failures', async () => {
    const unreachable = new OllamaClient({ host: 'http://127.0.0.1:1', embeddingTimeoutMs: 500 });
    await assert.rejects(unreachable.embed('x'), /Could not reach Ollama/);
  });

  it('rejects an empty chat response', async () => {
    const client = new OllamaClient({ host });
    const previous = chatContent;
    chatContent = '';
    try {
      await assert.rejects(client.extract(post), /empty chat response/);
    } finally {
      chatContent = previous;
    }
  });
});

/**
 * ComperFlow local ingestion agent.
 *
 *   npm run ingest -- --file workers/fixtures/sample-posts.json
 *   cat posts.json | npm run ingest
 *   npm run ingest -- --file posts.json --dry-run
 *
 * Raw posts are extracted with the local Ollama chat model, embedded with
 * `nomic-embed-text`, then handed to the database's three-tier dedup funnel.
 */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  DEFAULT_CHAT_MODEL,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_OLLAMA_HOST,
  type IngestCompetitionResponse,
  type RawCompetitionPost,
} from '@comperflow/shared-models';
import { canonicalizeUrl, hashCanonicalUrl } from '@comperflow/ingest-core';
import { INGEST_FUNCTIONS, createFunctionCaller, createPool } from './db';
import { buildEmbeddingInput } from './extract';
import { OllamaClient } from './ollama';
import { ingestPosts } from './pipeline';

interface CliOptions {
  readonly file?: string;
  readonly dryRun: boolean;
  readonly limit?: number;
}

function parseCli(): CliOptions {
  const { values } = parseArgs({
    options: {
      file: { type: 'string', short: 'f' },
      'dry-run': { type: 'boolean', default: false },
      limit: { type: 'string', short: 'l' },
    },
    allowPositionals: false,
  });

  const limitRaw = values.limit;
  const limit = limitRaw === undefined ? undefined : Number.parseInt(limitRaw, 10);
  if (limit !== undefined && (!Number.isFinite(limit) || limit < 0)) {
    throw new Error('--limit must be a non-negative integer');
  }

  return {
    file: values.file,
    dryRun: values['dry-run'] ?? false,
    limit,
  };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function asPost(value: unknown, index: number): RawCompetitionPost {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Post ${index} is not an object`);
  }
  const record = value as Record<string, unknown>;
  const url = typeof record['url'] === 'string' ? record['url'].trim() : '';
  const title = typeof record['title'] === 'string' ? record['title'].trim() : '';
  if (!url || !title) {
    throw new Error(`Post ${index} needs a title and url`);
  }

  return {
    sourceId: typeof record['sourceId'] === 'string' && record['sourceId'] ? record['sourceId'] : `post-${index + 1}`,
    source: typeof record['source'] === 'string' && record['source'] ? record['source'] : 'manual',
    url,
    title,
    body: typeof record['body'] === 'string' ? record['body'] : undefined,
    postedAt: typeof record['postedAt'] === 'string' ? record['postedAt'] : undefined,
  };
}

async function loadPosts(file?: string): Promise<RawCompetitionPost[]> {
  const raw = file ? await readFile(file, 'utf8') : await readStdin();
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Input must be a JSON array of posts');
  }
  return parsed.map(asPost);
}

async function main(): Promise<void> {
  const cli = parseCli();
  const posts = await loadPosts(cli.file);
  if (posts.length === 0) {
    console.log('No posts to process.');
    return;
  }

  const ollama = new OllamaClient({
    host: process.env['OLLAMA_HOST'] ?? DEFAULT_OLLAMA_HOST,
    chatModel: process.env['OLLAMA_CHAT_MODEL'] ?? DEFAULT_CHAT_MODEL,
    embeddingModel: process.env['OLLAMA_EMBEDDING_MODEL'] ?? DEFAULT_EMBEDDING_MODEL,
  });

  if (!(await ollama.health())) {
    throw new Error('Ollama is not reachable. Start it with `ollama serve` and try again.');
  }

  if (cli.dryRun) {
    const selected = cli.limit === undefined ? posts : posts.slice(0, cli.limit);
    for (const [index, post] of selected.entries()) {
      const draft = await ollama.extract(post);
      const embedding = await ollama.embed(buildEmbeddingInput(draft)).catch(() => null);
      console.log(
        JSON.stringify(
          {
            sourceId: post.sourceId,
            index: index + 1,
            draft,
            canonicalUrl: canonicalizeUrl(draft.url),
            urlHash: hashCanonicalUrl(draft.url),
            embeddingDimensions: embedding?.length ?? 0,
          },
          null,
          2,
        ),
      );
    }
    return;
  }

  const pool = createPool();
  const caller = createFunctionCaller(pool, INGEST_FUNCTIONS);

  try {
    const report = await ingestPosts(
      posts,
      {
        extract: (post) => ollama.extract(post),
        embed: (draft) => ollama.embed(buildEmbeddingInput(draft)),
        ingest: (payload) =>
          caller.call<IngestCompetitionResponse>(
            'api_ingest_competition',
            payload as unknown as Record<string, unknown>,
          ),
        onWarning: (message, post) => console.warn(`  ! ${post.sourceId}: ${message}`),
      },
      { limit: cli.limit },
    );

    for (const error of report.errors) {
      console.error(`  ✗ ${error.sourceId}: ${error.message}`);
    }
    for (const result of report.results) {
      console.log(
        `  ${result.decision}${result.tier ? ` (tier ${result.tier})` : ''} → ${result.competitionId}`,
      );
    }

    console.log(JSON.stringify(report, null, 2));
    if (report.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(`Ingestion failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});

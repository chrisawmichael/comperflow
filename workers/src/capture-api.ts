/**
 * capture-api (:3100): the extension's analysis service. It holds no database
 * connection: drafts go to ingest-api through the outbox, reads go to read-api.
 * Admin identity for read-terms is resolved by read-api's GET /api/me.
 */
import type { IncomingMessage, Server } from 'node:http';
import {
  MAX_CAPTURE_HTML_CHARS,
  MAX_CAPTURE_TEXT_CHARS,
  MAX_TERMS_TEXT_CHARS,
  type CaptureResult,
  type CapturedPage,
  type EntryQuestion,
  type ExtractedCompetitionDraft,
  type TermsFindings,
  type TermsReadResponse,
} from '@comp-pulse/shared-models';
import { capturePage, type EnrichFromTerms } from './capture';
import { entryUrlLoads } from './entry-url';
import { createCaptureQueue, resolveLlmConcurrency } from './capture-queue';
import { parseEntryQuestions, resolveEntryQuestions } from './entry-questions';
import { resolveEntryBrowserPath, type EntryAgentOptions } from './entry';
import { enforceRateLimit } from './auth-guards';
import {
  ApiHttpError,
  createJsonService,
  readJson,
  requireString,
  requireUuid,
  type Route,
} from './http-kit';
import type { IngestClient } from './ingest-client';
import { JobRegistry } from './jobs';
import type { LlmProvider } from './llm-types';
import type { DraftSubmitter } from './outbox-flusher';
import { createRateLimiter } from './rate-limit';
import type { ReadClient } from './read-client';
import { TermsFetchError, fetchPublicText, type PublicText } from './safe-fetch';
import { readTerms } from './terms';
import { createTermsEnricher } from './terms-enrich';

export interface CaptureApiServerOptions {
  /** Writes other than drafts (terms gap fill) go through this client. */
  readonly ingest: IngestClient;
  readonly reader: ReadClient;
  /** Delivers drafts via the durable outbox. */
  readonly submitter: DraftSubmitter;
  /** Classifies and extracts captured pages. Extension routes answer 503 without it. */
  readonly llm?: LlmProvider;
  /** Stronger provider for the entry agent; falls back to `llm`. */
  readonly agentLlm?: LlmProvider;
  readonly entry?: Partial<EntryAgentOptions>;
  /** Per-user limit for reading terms on demand. Default 10 per 10 minutes. */
  readonly termsRateLimit?: { readonly limit: number; readonly windowMs: number; readonly now?: () => number };
  /** Fetches terms pages. Defaults to the SSRF-safe fetcher; replaceable in tests. */
  readonly termsFetcher?: (url: string) => Promise<PublicText>;
  /** Terms enrichment after a capture. Defaults to one built from `llm`, `termsFetcher` and `ingest`. */
  readonly enrichFromTerms?: EnrichFromTerms;
  /** Checks that a cleaned entry link still loads. Defaults to the SSRF-safe probe. */
  readonly checkEntryUrl?: (url: string) => Promise<boolean>;
  /** Captures run at once. Defaults to `LLM_CONCURRENCY`, itself defaulting to 1. */
  readonly llmConcurrency?: number;
  readonly allowedOrigins?: readonly string[];
  readonly maxBodyBytes?: number;
  readonly log?: (message: string) => void;
}

/** Body ceiling for a captured page: readable text plus capped markup. */
const CAPTURE_BODY_LIMIT = 2_000_000;
/** Body ceiling for pasted terms. */
const TERMS_BODY_LIMIT = 512 * 1024;

function requireLlm(llm: LlmProvider | undefined): LlmProvider {
  if (!llm) {
    throw new ApiHttpError(503, 'llm_unavailable', 'No local model provider is configured');
  }
  return llm;
}

const TERMS_ERRORS = {
  blocked: { status: 400, code: 'terms_url_blocked' },
  unsupported: { status: 422, code: 'terms_unsupported' },
  failed: { status: 502, code: 'terms_fetch_failed' },
} as const;

export function createCaptureApiServer(options: CaptureApiServerOptions): Server {
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const jobs = new JobRegistry();
  // Captures are queued, not run on arrival: a burst of tabs waits its turn instead of
  // overwhelming the local model. The HTTP request stays open until its own capture settles.
  const captureQueue = createCaptureQueue({ concurrency: options.llmConcurrency ?? resolveLlmConcurrency(), log });
  const termsLimiter = createRateLimiter({
    limit: options.termsRateLimit?.limit ?? 10,
    windowMs: options.termsRateLimit?.windowMs ?? 10 * 60_000,
    now: options.termsRateLimit?.now,
  });
  const fetchTerms = options.termsFetcher ?? ((url: string) => fetchPublicText(url));

  async function readTermsOrThrow(
    input: { text?: string; url: string; title: string; promoter: string | null },
    llm: LlmProvider,
  ): Promise<TermsFindings> {
    try {
      return await readTerms({ ...input, url: input.url === '' ? undefined : input.url }, { llm, fetchText: fetchTerms });
    } catch (error) {
      if (error instanceof TermsFetchError) {
        const mapped = TERMS_ERRORS[error.kind];
        throw new ApiHttpError(mapped.status, mapped.code, error.message);
      }
      throw error;
    }
  }

  async function readTermsRoute(req: IncomingMessage): Promise<TermsReadResponse> {
    // read-api decides who is an admin; this service only forwards the caller's token.
    const user = await options.reader.me(req.headers.authorization);
    if (!user.isAdmin) {
      throw new ApiHttpError(403, 'forbidden', 'Administrator access is required');
    }
    const llm = requireLlm(options.llm);
    const body = await readJson(req, TERMS_BODY_LIMIT);
    const competitionId = requireString(body, 'competitionId');
    requireUuid(competitionId, 'competitionId');
    const pasted = typeof body['text'] === 'string' ? body['text'].trim() : '';
    const bodyUrl = typeof body['termsUrl'] === 'string' ? body['termsUrl'].trim() : '';
    const competition = (await options.reader.getCompetition(competitionId))?.competition;
    if (!competition) {
      throw new ApiHttpError(404, 'not_found', 'Competition not found');
    }
    const termsUrl = bodyUrl || competition.termsUrl?.trim() || '';
    if (pasted === '' && termsUrl === '') {
      throw new ApiHttpError(400, 'invalid_request', 'Paste the terms text or provide a terms URL');
    }
    enforceRateLimit(termsLimiter, user.id);
    const findings = await readTermsOrThrow(
      {
        text: pasted === '' ? undefined : pasted.slice(0, MAX_TERMS_TEXT_CHARS),
        url: termsUrl,
        title: competition.title,
        promoter: competition.promoter ?? null,
      },
      llm,
    );
    return { source: pasted === '' ? 'url' : 'text', findings };
  }

  async function captureRoute(req: IncomingMessage): Promise<CaptureResult> {
    const llm = requireLlm(options.llm);
    const body = await readJson(req, Math.max(maxBodyBytes, CAPTURE_BODY_LIMIT));
    const url = requireString(body, 'url');
    const title = requireString(body, 'title');
    const text = typeof body['text'] === 'string' ? body['text'] : '';
    if (text.trim() === '') {
      throw new ApiHttpError(400, 'invalid_request', '"text" is required');
    }
    // Frames the extension could not read: clamped, so a caller cannot flood the warnings.
    const framesUnread =
      typeof body['framesUnread'] === 'number' && Number.isFinite(body['framesUnread'])
        ? Math.min(Math.max(Math.trunc(body['framesUnread']), 0), 50)
        : 0;
    const page: CapturedPage = {
      url,
      title: title.slice(0, 300),
      text: text.slice(0, MAX_CAPTURE_TEXT_CHARS),
      // The extension cuts the text before sending and says so; another caller may send more than the limit.
      textTruncated: body['textTruncated'] === true || text.length > MAX_CAPTURE_TEXT_CHARS,
      framesUnread,
      html: typeof body['html'] === 'string' ? body['html'].slice(0, MAX_CAPTURE_HTML_CHARS) : undefined,
      capturedAt: new Date().toISOString(),
    };
    // The reply is this capture's own outcome, sent only when its queued task settles.
    return captureQueue.run(() =>
      capturePage(page, {
        llm,
        answerLlm: options.agentLlm,
        ingest: (payload) => options.submitter.submit(payload),
        enrichFromTerms: options.enrichFromTerms ?? createTermsEnricher({ llm, fetchText: fetchTerms, ingest: options.ingest }),
        checkEntryUrl: options.checkEntryUrl ?? ((url) => entryUrlLoads(url)),
        onWarning: (message) => log(`Capture warning: ${message}`),
      }),
    );
  }

  async function enterRoute(req: IncomingMessage): Promise<{ jobId: string }> {
    const agentLlm = requireLlm(options.agentLlm ?? options.llm);
    const body = await readJson(req, maxBodyBytes);
    const url = requireString(body, 'url');
    let title = typeof body['title'] === 'string' ? body['title'] : undefined;
    let stored: readonly EntryQuestion[] = [];
    const competitionId = typeof body['competitionId'] === 'string' ? body['competitionId'] : undefined;
    if (competitionId) {
      requireUuid(competitionId, 'competitionId');
      const competition = (await options.reader.getCompetition(competitionId))?.competition;
      if (competition) {
        title = title ?? competition.title;
        stored = parseEntryQuestions(competition.entryQuestions);
      }
    }
    const entryOptions: EntryAgentOptions = {
      ...options.entry,
      browserPath: options.entry?.browserPath ?? resolveEntryBrowserPath(),
      // Submitting is opt-in: filling the form and stopping is the default.
      allowSubmit: options.entry?.allowSubmit === true,
    };
    const job = jobs.start('enter', async () => {
      const { enterCompetition } = await import('./entry');
      return enterCompetition({ url, title, questions: resolveEntryQuestions(body, stored) }, agentLlm, entryOptions);
    });
    return { jobId: job.id };
  }

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/health',
      handle: async () => ({ status: 'ok', outbox: await options.submitter.counts() }),
    },
    { method: 'GET', path: '/api/extension/outbox', handle: () => options.submitter.counts() },
    {
      method: 'GET',
      path: /^\/api\/extension\/jobs\/([^/]+)$/,
      handle({ params: [jobId] }) {
        const job = jobs.get(jobId);
        if (!job) {
          throw new ApiHttpError(404, 'not_found', 'Capture job not found');
        }
        return job;
      },
    },
    { method: 'POST', path: '/api/review/read-terms', handle: ({ req }) => readTermsRoute(req) },
    // 200 with this capture's own result, however long it waited in the queue.
    { method: 'POST', path: '/api/extension/capture', handle: ({ req }) => captureRoute(req) },
    { method: 'POST', path: '/api/extension/enter', handle: async (ctx) => ctx.json(202, await enterRoute(ctx.req)) },
  ];

  return createJsonService({ routes, allowedOrigins: options.allowedOrigins, allowExtension: true, log });
}

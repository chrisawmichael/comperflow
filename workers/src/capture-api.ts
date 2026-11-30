/**
 * capture-api (:3100): the extension's analysis service. It holds no database
 * connection: drafts go to ingest-api through the outbox, reads go to read-api.
 * Admin identity for read-terms is resolved by read-api's GET /api/me.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  MAX_CAPTURE_HTML_CHARS,
  MAX_CAPTURE_TEXT_CHARS,
  MAX_TERMS_TEXT_CHARS,
  type CapturedPage,
  type EntryQuestion,
  type ExtractedCompetitionDraft,
  type TermsFindings,
  type TermsReadResponse,
} from '@comp-pulse/shared-models';
import { capturePage } from './capture';
import { parseEntryQuestions, resolveEntryQuestions } from './entry-questions';
import { resolveEntryBrowserPath, type EntryAgentOptions } from './entry';
import {
  ApiHttpError,
  DEFAULT_ALLOWED_ORIGINS,
  corsHeaders,
  describe,
  isAllowedOrigin,
  readJson,
  requireString,
  requireUuid,
  sendJson,
  toHttpError,
} from './http-kit';
import type { IngestClient } from './ingest-client';
import { JobRegistry } from './jobs';
import type { LlmProvider } from './llm-types';
import type { DraftSubmitter } from './outbox-flusher';
import { createRateLimiter } from './rate-limit';
import type { ReadClient } from './read-client';
import { TermsFetchError, fetchPublicText, type PublicText } from './safe-fetch';
import { readTerms } from './terms';

export interface CaptureApiServerOptions {
  /** Writes other than drafts (forum link, gap fill) go through this client. */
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
  readonly allowedOrigins?: readonly string[];
  readonly maxBodyBytes?: number;
  readonly log?: (message: string) => void;
}

/** Body ceiling for a captured page: readable text plus capped markup. */
const CAPTURE_BODY_LIMIT = 2_000_000;
/** Body ceiling for pasted terms. */
const TERMS_BODY_LIMIT = 512 * 1024;

const TERMS_ERRORS = {
  blocked: { status: 400, code: 'terms_url_blocked' },
  unsupported: { status: 422, code: 'terms_unsupported' },
  failed: { status: 502, code: 'terms_fetch_failed' },
} as const;

const KNOWN_PATHS = new Set([
  '/api/health',
  '/api/extension/capture',
  '/api/extension/enter',
  '/api/extension/outbox',
  '/api/review/read-terms',
]);

export function createCaptureApiServer(options: CaptureApiServerOptions): Server {
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const jobs = new JobRegistry();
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

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      log(`Unhandled request error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      if (!res.headersSent) {
        sendJson(res, 500, { error: { code: 'internal_error', message: 'Unexpected server error' } }, null);
      } else {
        res.end();
      }
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const origin = req.headers.origin;
    const corsOrigin = typeof origin === 'string' && isAllowedOrigin(origin, allowedOrigins, true) ? origin : null;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(corsOrigin));
      res.end();
      return;
    }

    try {
      const method = req.method ?? 'GET';
      const path = url.pathname;

      if (method === 'GET' && path === '/api/health') {
        sendJson(res, 200, { status: 'ok', outbox: await options.submitter.counts() }, corsOrigin);
        return;
      }

      if (method === 'GET' && path === '/api/extension/outbox') {
        sendJson(res, 200, await options.submitter.counts(), corsOrigin);
        return;
      }

      const jobMatch = /^\/api\/extension\/jobs\/([^/]+)$/.exec(path);
      if (method === 'GET' && jobMatch) {
        const job = jobs.get(decodeURIComponent(jobMatch[1]));
        if (!job) {
          throw new ApiHttpError(404, 'not_found', 'Capture job not found');
        }
        sendJson(res, 200, job, corsOrigin);
        return;
      }

      if (method === 'POST') {
        switch (path) {
          case '/api/review/read-terms': {
            // read-api decides who is an admin; this service only forwards the caller's token.
            const user = await options.reader.me(req.headers.authorization);
            if (!user.isAdmin) {
              throw new ApiHttpError(403, 'forbidden', 'Administrator access is required');
            }
            const llm = options.llm;
            if (!llm) {
              throw new ApiHttpError(503, 'llm_unavailable', 'No local model provider is configured');
            }
            const body = await readJson(req, TERMS_BODY_LIMIT);
            requireString(body, 'competitionId');
            const competitionId = body['competitionId'] as string;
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
            const limit = termsLimiter.take(user.id);
            if (!limit.allowed) {
              throw new ApiHttpError(429, 'rate_limited', 'Too many requests, try again later', {
                'retry-after': String(limit.retryAfterSeconds),
              });
            }
            const findings = await readTermsOrThrow(
              {
                text: pasted === '' ? undefined : pasted.slice(0, MAX_TERMS_TEXT_CHARS),
                url: termsUrl,
                title: competition.title ?? '',
                promoter: competition.promoter ?? null,
              },
              llm,
            );
            const response: TermsReadResponse = { source: pasted === '' ? 'url' : 'text', findings };
            sendJson(res, 200, response, corsOrigin);
            return;
          }
          case '/api/extension/capture': {
            const llm = options.llm;
            if (!llm) {
              throw new ApiHttpError(503, 'llm_unavailable', 'No local model provider is configured');
            }
            const body = await readJson(req, Math.max(maxBodyBytes, CAPTURE_BODY_LIMIT));
            requireString(body, 'url');
            requireString(body, 'title');
            const text = typeof body['text'] === 'string' ? body['text'] : '';
            if (text.trim() === '') {
              throw new ApiHttpError(400, 'invalid_request', '"text" is required');
            }

            const page: CapturedPage = {
              url: body['url'] as string,
              title: (body['title'] as string).slice(0, 300),
              text: text.slice(0, MAX_CAPTURE_TEXT_CHARS),
              // The extension cuts the text before sending and says so; another caller may send more than the limit.
              textTruncated: body['textTruncated'] === true || text.length > MAX_CAPTURE_TEXT_CHARS,
              html:
                typeof body['html'] === 'string'
                  ? body['html'].slice(0, MAX_CAPTURE_HTML_CHARS)
                  : undefined,
              capturedAt: new Date().toISOString(),
            };

            const job = jobs.start('capture', () =>
              capturePage(page, {
                llm,
                answerLlm: options.agentLlm,
                ingest: (payload, context) => options.submitter.submit(payload, context),
                attachForum: (payload) => options.ingest.attachForum(payload),
                fillGaps: (payload) => options.ingest.fillGaps(payload),
                enrichFromTerms: async (input) => {
                  const findings = await readTerms(
                    { url: input.termsUrl, title: input.title, promoter: input.promoter },
                    { llm, fetchText: fetchTerms },
                  );
                  const result = await options.ingest.fillGaps({
                    competitionId: input.competitionId,
                    draft: findingsToDraft(findings),
                  });
                  return result.filled;
                },
                onWarning: (message) => log(`Capture warning: ${message}`),
              }),
            );

            sendJson(res, 202, { jobId: job.id }, corsOrigin);
            return;
          }
          case '/api/extension/enter': {
            const agentLlm = options.agentLlm ?? options.llm;
            if (!agentLlm) {
              throw new ApiHttpError(503, 'llm_unavailable', 'No local model provider is configured');
            }
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'url');

            let title = typeof body['title'] === 'string' ? body['title'] : undefined;
            let stored: readonly EntryQuestion[] = [];

            const competitionId =
              typeof body['competitionId'] === 'string' ? body['competitionId'] : undefined;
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
              return enterCompetition(
                { url: body['url'] as string, title, questions: resolveEntryQuestions(body, stored) },
                agentLlm,
                entryOptions,
              );
            });

            sendJson(res, 202, { jobId: job.id }, corsOrigin);
            return;
          }
          default:
            break;
        }
      }

      if (KNOWN_PATHS.has(path) || /^\/api\/extension\/jobs\/[^/]+$/.test(path)) {
        throw new ApiHttpError(405, 'method_not_allowed', 'Use the documented method for this endpoint');
      }
      throw new ApiHttpError(404, 'not_found', `No route for ${req.method ?? 'GET'} ${path}`);
    } catch (error) {
      if (!(error instanceof ApiHttpError)) {
        log(`Request failed: ${describe(error)}`);
      }
      const { status, code, message } = toHttpError(error, log);
      const headers = error instanceof ApiHttpError ? error.headers : {};
      sendJson(res, status, { error: { code, message } }, corsOrigin, headers);
    }
  }
}

/** Findings as a partial draft for gap fill, which only sets fields that are still empty. */
function findingsToDraft(findings: TermsFindings): Partial<ExtractedCompetitionDraft> {
  return { ...findings };
}

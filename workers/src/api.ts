import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  DEFAULT_LIST_LIMIT,
  MAX_CAPTURE_HTML_CHARS,
  MAX_CAPTURE_TEXT_CHARS,
  MAX_TERMS_TEXT_CHARS,
  type CapturedPage,
  type EntryQuestion,
  type ExtractedCompetitionDraft,
  type IngestCompetitionResponse,
  type TermsFindings,
  type TermsReadResponse,
} from '@comp-pulse/shared-models';
import { AuthError, resolveAdmin, type AuthUser, type TokenVerifier } from './auth';
import { capturePage } from './capture';
import type { FunctionCaller, SqlFunction } from './db';
import { parseEntryQuestions, resolveEntryQuestions } from './entry-questions';
import { resolveEntryBrowserPath, type EntryAgentOptions } from './entry';
import { JobRegistry } from './jobs';
import type { LlmProvider } from './llm-types';
import { createRateLimiter, type RateLimiter } from './rate-limit';
import { TermsFetchError, fetchPublicText, type PublicText } from './safe-fetch';
import { readTerms } from './terms';

export interface ApiServerOptions {
  readonly call: FunctionCaller['call'];
  readonly allowedOrigins?: readonly string[];
  readonly log?: (message: string) => void;
  readonly maxBodyBytes?: number;
  /** Classifies and extracts captured pages. Extension routes answer 503 without it. */
  readonly llm?: LlmProvider;
  /** Stronger provider for the entry agent; falls back to `llm`. */
  readonly agentLlm?: LlmProvider;
  readonly entry?: Partial<EntryAgentOptions>;
  /** Token verifier and admin allowlist. Without it, protected routes answer 503. */
  readonly auth?: { readonly verifier: TokenVerifier; readonly adminEmails: readonly string[] };
  /** Public browser config served at GET /api/config. */
  readonly publicConfig?: { readonly supabaseUrl: string; readonly supabaseAnonKey: string };
  /** Per-user limit for account export and delete (each has its own bucket). Default 5 per 10 minutes. */
  readonly accountRateLimit?: { readonly limit: number; readonly windowMs: number; readonly now?: () => number };
  /** Per-user limit for reading terms on demand. Default 10 per 10 minutes. */
  readonly termsRateLimit?: { readonly limit: number; readonly windowMs: number; readonly now?: () => number };
  /** Fetches terms pages. Defaults to the SSRF-safe fetcher; replaceable in tests. */
  readonly termsFetcher?: (url: string) => Promise<PublicText>;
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
interface CompetitionDetail {
  readonly competition?: {
    readonly title?: string;
    readonly promoter?: string | null;
    readonly termsUrl?: string | null;
    readonly entryQuestions?: readonly EntryQuestion[];
  };
}

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:4200',
  'http://127.0.0.1:4200',
  'http://localhost:4300',
  'http://127.0.0.1:4300',
];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ApiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiHttpError';
  }
}

export function createApiServer(options: ApiServerOptions): Server {
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const jobs = new JobRegistry();
  const accountLimit = {
    limit: options.accountRateLimit?.limit ?? 5,
    windowMs: options.accountRateLimit?.windowMs ?? 10 * 60_000,
    now: options.accountRateLimit?.now,
  };
  const exportLimiter = createRateLimiter(accountLimit);
  const deleteLimiter = createRateLimiter(accountLimit);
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

  /** Verifies the Bearer token. The only place that parses the header and maps verifier errors. */
  async function requireUser(req: IncomingMessage): Promise<AuthUser> {
    const auth = options.auth;
    if (!auth) {
      throw new ApiHttpError(503, 'auth_unavailable', 'Authentication is not configured on this server');
    }
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    if (!match) {
      throw new ApiHttpError(401, 'unauthorized', 'Sign in to continue', { 'www-authenticate': 'Bearer' });
    }
    try {
      return await auth.verifier.verify(match[1]);
    } catch (error) {
      if (error instanceof AuthError && error.code === 'unauthorized') {
        throw new ApiHttpError(401, 'unauthorized', 'Invalid or expired token', { 'www-authenticate': 'Bearer' });
      }
      log(`Auth unavailable: ${describe(error)}`);
      throw new ApiHttpError(503, 'auth_unavailable', 'Authentication service unavailable');
    }
  }

  /** The signed-in user, or null for anonymous callers (no auth configured, no token, or an unusable one). */
  async function optionalUser(req: IncomingMessage): Promise<AuthUser | null> {
    if (!options.auth) {
      return null;
    }
    try {
      return await requireUser(req);
    } catch (error) {
      if (error instanceof ApiHttpError) {
        return null;
      }
      throw error;
    }
  }

  async function requireAdmin(req: IncomingMessage): Promise<AuthUser> {
    const user = await requireUser(req);
    if (!(await isAdmin(user))) {
      throw new ApiHttpError(403, 'forbidden', 'Administrator access is required');
    }
    return user;
  }

  function enforceRateLimit(limiter: RateLimiter, userId: string): void {
    const result = limiter.take(userId);
    if (!result.allowed) {
      throw new ApiHttpError(429, 'rate_limited', 'Too many requests, try again later', {
        'retry-after': String(result.retryAfterSeconds),
      });
    }
  }

  function isAdmin(user: AuthUser): Promise<boolean> {
    return options.auth ? resolveAdmin(user, options.call, options.auth.adminEmails) : Promise.resolve(false);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const origin = req.headers.origin;
    const corsOrigin =
      typeof origin === 'string' && isAllowedOrigin(origin, allowedOrigins) ? origin : null;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(corsOrigin));
      res.end();
      return;
    }

    try {
      const method = req.method ?? 'GET';
      const path = url.pathname;

      if (method === 'GET' && path === '/api/health') {
        try {
          const stats = await options.call<Record<string, unknown>>('api_dashboard_stats', {});
          sendJson(res, 200, { status: 'ok', stats }, corsOrigin);
        } catch (error) {
          log(`Health check failed: ${describe(error)}`);
          sendJson(res, 503, { status: 'degraded', database: 'unavailable' }, corsOrigin);
        }
        return;
      }

      if (method === 'GET' && path === '/api/config') {
        if (!options.publicConfig) {
          throw new ApiHttpError(503, 'auth_unavailable', 'Sign-in is not configured on this server');
        }
        sendJson(res, 200, options.publicConfig, corsOrigin);
        return;
      }
      if (method === 'GET' && path === '/api/me') {
        const user = await requireUser(req);
        sendJson(res, 200, { id: user.userId, email: user.email, isAdmin: await isAdmin(user) }, corsOrigin);
        return;
      }
      if (method === 'GET' && path === '/api/me/export') {
        const { userId } = await requireUser(req);
        enforceRateLimit(exportLimiter, userId);
        const result = await options.call('api_export_my_data', { userId });
        if (result === null) {
          throw new ApiHttpError(404, 'not_found', 'Account not found');
        }
        sendJson(res, 200, result, corsOrigin, {
          'content-disposition': `attachment; filename="comp-pulse-data-${new Date().toISOString().slice(0, 10)}.json"`,
        });
        return;
      }
      if (method === 'GET' && path === '/api/stats') {
        await requireAdmin(req);
        sendJson(res, 200, await options.call('api_dashboard_stats', {}), corsOrigin);
        return;
      }

      if (method === 'GET' && path === '/api/label-suggestions') {
        await requireAdmin(req);
        sendJson(res, 200, await options.call('api_label_suggestions', {}), corsOrigin);
        return;
      }

      if (method === 'GET' && path === '/api/labels') {
        sendJson(res, 200, await options.call('api_list_labels', {}), corsOrigin);
        return;
      }

      if (method === 'GET' && path === '/api/competition-types') {
        sendJson(res, 200, await options.call('api_list_competition_types', {}), corsOrigin);
        return;
      }

      if (method === 'GET' && path === '/api/forums') {
        sendJson(res, 200, await options.call('api_list_forums', {}), corsOrigin);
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

      if (method === 'POST' && path === '/api/comments') {
        const user = await requireUser(req);
        const body = await readJson(req, 64 * 1024);
        sendJson(res, 201, await options.call('api_add_comment', { ...body, userId: user.userId }), corsOrigin);
        return;
      }

      const detailMatch = /^\/api\/competitions\/([^/]+)$/.exec(path);
      if (method === 'GET' && detailMatch) {
        const competitionId = decodeURIComponent(detailMatch[1]);
        requireUuid(competitionId, 'competitionId');
        const user = await optionalUser(req);
        const result = await options.call('api_get_competition', {
          competitionId,
          userId: user?.userId,
        });
        if (result === null) {
          throw new ApiHttpError(404, 'not_found', 'Competition not found');
        }
        sendJson(res, 200, result, corsOrigin);
        return;
      }

      if (method === 'POST') {
        switch (path) {
          case '/api/competitions/list': {
            const user = await optionalUser(req);
            // A client-supplied userId never survives: only the verified one is sent.
            const { userId: _clientUserId, ...rest } = await readJson(req, maxBodyBytes);
            const request = {
              ...rest,
              limit: rest['limit'] === undefined ? DEFAULT_LIST_LIMIT : rest['limit'],
              ...(user ? { userId: user.userId } : {}),
            };
            sendJson(res, 200, await options.call('api_list_competitions', request), corsOrigin);
            return;
          }
          case '/api/tracking': {
            const user = await requireUser(req);
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireString(body, 'state');
            sendJson(res, 200, await options.call('api_set_tracking', { ...body, userId: user.userId }), corsOrigin);
            return;
          }
          case '/api/me/delete': {
            const user = await requireUser(req);
            enforceRateLimit(deleteLimiter, user.userId);
            const body = await readJson(req, 4 * 1024);
            requireString(body, 'confirmEmail');
            if (await isAdmin(user)) {
              throw new ApiHttpError(
                409,
                'conflict',
                'Administrators cannot delete their own account. Remove your address from ADMIN_EMAILS and restart the API first.',
              );
            }
            sendJson(
              res,
              200,
              await options.call('api_delete_account', { userId: user.userId, confirmEmail: body['confirmEmail'] }),
              corsOrigin,
            );
            return;
          }
          case '/api/review/queue': {
            await requireAdmin(req);
            const body = await readJson(req, maxBodyBytes);
            sendJson(res, 200, await options.call('api_review_queue', body), corsOrigin);
            return;
          }
          case '/api/review/action': {
            await requireAdmin(req);
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireString(body, 'action');
            sendJson(res, 200, await options.call('api_review_competition', body), corsOrigin);
            return;
          }
          case '/api/review/delete': {
            await requireAdmin(req);
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireUuid(body['competitionId'] as string, 'competitionId');
            sendJson(res, 200, await options.call('api_delete_competition', body), corsOrigin);
            return;
          }
          case '/api/review/read-terms': {
            const user = await requireAdmin(req);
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
            const detail = await options.call<CompetitionDetail | null>('api_get_competition', { competitionId });
            const competition = detail?.competition;
            if (!competition) {
              throw new ApiHttpError(404, 'not_found', 'Competition not found');
            }
            const url = bodyUrl || competition.termsUrl?.trim() || '';
            if (pasted === '' && url === '') {
              throw new ApiHttpError(400, 'invalid_request', 'Paste the terms text or provide a terms URL');
            }
            enforceRateLimit(termsLimiter, user.userId);
            const findings = await readTermsOrThrow(
              {
                text: pasted === '' ? undefined : pasted.slice(0, MAX_TERMS_TEXT_CHARS),
                url,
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
                ingest: (payload) =>
                  options.call<IngestCompetitionResponse>(
                    'api_ingest_competition',
                    payload as unknown as Record<string, unknown>,
                  ),
                attachForum: (payload) => options.call('api_attach_forum_source', payload),
                fillGaps: (payload) =>
                  options.call<{ filled: string[] }>(
                    'api_fill_competition_gaps',
                    payload as unknown as Record<string, unknown>,
                  ),
                enrichFromTerms: async (input) => {
                  const findings = await readTerms(
                    { url: input.termsUrl, title: input.title, promoter: input.promoter },
                    { llm, fetchText: fetchTerms },
                  );
                  const result = await options.call<{ filled: string[] }>('api_fill_competition_gaps', {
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
              const detail = await options.call<CompetitionDetail | null>('api_get_competition', {
                competitionId,
              });
              const competition = detail?.competition;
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

        if (isKnownPath(path)) {
          throw new ApiHttpError(405, 'method_not_allowed', 'Use the documented method for this endpoint');
        }
      } else if (isKnownPath(path)) {
        throw new ApiHttpError(405, 'method_not_allowed', 'Use the documented method for this endpoint');
      }

      throw new ApiHttpError(404, 'not_found', `No route for ${req.method ?? 'GET'} ${path}`);
    } catch (error) {
      const { status, code, message } = toHttpError(error, log);
      const headers = error instanceof ApiHttpError ? error.headers : {};
      sendJson(res, status, { error: { code, message } }, corsOrigin, headers);
    }
  }
}

/** Findings as a partial draft for api_fill_competition_gaps, which only sets fields that are still empty. */
function findingsToDraft(findings: TermsFindings): Partial<ExtractedCompetitionDraft> {
  return { ...findings };
}
function isKnownPath(path: string): boolean {
  return (
    path.startsWith('/api/') &&
    (path === '/api/competitions/list' ||
      path === '/api/tracking' ||
      path === '/api/review/queue' ||
      path === '/api/review/action' ||
      path === '/api/review/delete' ||
      path === '/api/review/read-terms' ||
      path === '/api/extension/capture' ||
      path === '/api/extension/enter' ||
      path === '/api/stats' ||
      path === '/api/label-suggestions' ||
      path === '/api/me' ||
      path === '/api/me/export' ||
      path === '/api/me/delete' ||
      path === '/api/config' ||
      path === '/api/health' ||
      /^\/api\/competitions\/[^/]+$/.test(path) ||
      /^\/api\/extension\/jobs\/[^/]+$/.test(path))
  );
}

/**
 * Chrome extensions call from `chrome-extension://<id>`, and the id differs per
 * unpacked install, so those origins are accepted without being enumerated.
 */
function isAllowedOrigin(origin: string, allowedOrigins: readonly string[]): boolean {
  return allowedOrigins.includes(origin) || origin.startsWith('chrome-extension://');
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-max-age': '600',
  };
  if (origin) {
    headers['access-control-allow-origin'] = origin;
    headers['vary'] = 'Origin';
  }
  return headers;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  origin: string | null,
  extraHeaders: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body ?? null);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...corsHeaders(origin),
    ...extraHeaders,
  });
  res.end(payload);
}

async function readJson(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      throw new ApiHttpError(413, 'payload_too_large', 'Request body is too large');
    }
    chunks.push(buffer);
  }

  if (size === 0) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiHttpError(400, 'invalid_json', 'Request body must be valid JSON');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ApiHttpError(400, 'invalid_body', 'Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function requireString(body: Record<string, unknown>, key: string): void {
  if (typeof body[key] !== 'string' || (body[key] as string).trim() === '') {
    throw new ApiHttpError(400, 'invalid_request', `"${key}" is required`);
  }
}

function requireUuid(value: string, key: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new ApiHttpError(400, 'invalid_request', `"${key}" must be a UUID`);
  }
}

function parseLimit(raw: string | null): number {
  if (raw === null) {
    return 25;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 25;
}

function toHttpError(
  error: unknown,
  log: (message: string) => void,
): { status: number; code: string; message: string } {
  if (error instanceof ApiHttpError) {
    return { status: error.status, code: error.code, message: error.message };
  }

  const pgCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (pgCode) {
    case '22023':
      return { status: 400, code: 'invalid_request', message: messageOf(error) };
    case '22P02':
      return { status: 400, code: 'invalid_request', message: 'A supplied value had the wrong format' };
    case '23505':
      return { status: 409, code: 'conflict', message: messageOf(error) };
    case '23514':
      return { status: 400, code: 'invalid_request', message: messageOf(error) };
    default:
      break;
  }

  log(`Database/API error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  return { status: 500, code: 'internal_error', message: 'Unexpected server error' };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Request rejected';
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type { SqlFunction };

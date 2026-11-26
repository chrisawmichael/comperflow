import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  DEFAULT_LIST_LIMIT,
  MAX_CAPTURE_HTML_CHARS,
  MAX_CAPTURE_TEXT_CHARS,
  type CapturedPage,
  type IngestCompetitionResponse,
} from '@comp-pulse/shared-models';
import { AuthError, resolveAdmin, type TokenVerifier } from './auth';
import { capturePage } from './capture';
import type { FunctionCaller, SqlFunction } from './db';
import { resolveEntryBrowserPath, type EntryAgentOptions } from './entry';
import { JobRegistry } from './jobs';
import type { LlmProvider } from './llm-types';
import { createRateLimiter, type RateLimiter } from './rate-limit';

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
}

type AuthMode = 'optional' | 'required' | 'admin';

interface RequestUser {
  readonly id: string;
  readonly email: string | null;
}

/** Body ceiling for a captured page: readable text plus capped markup. */
const CAPTURE_BODY_LIMIT = 2_000_000;

interface CompetitionDetail {
  readonly competition?: {
    readonly title?: string;
    readonly entryQuestion?: string | null;
    readonly entryAnswer?: string | null;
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

  async function authenticate(req: IncomingMessage, mode: AuthMode): Promise<RequestUser | null> {
    const auth = options.auth;
    if (!auth) {
      if (mode === 'optional') {
        return null;
      }
      throw new ApiHttpError(503, 'auth_unavailable', 'Authentication is not configured on this server');
    }
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    if (!match) {
      if (mode === 'optional') {
        return null;
      }
      throw new ApiHttpError(401, 'unauthorized', 'Sign in to continue', { 'www-authenticate': 'Bearer' });
    }
    let verified;
    try {
      verified = await auth.verifier.verify(match[1]);
    } catch (error) {
      if (mode === 'optional') {
        return null;
      }
      if (error instanceof AuthError && error.code === 'unauthorized') {
        throw new ApiHttpError(401, 'unauthorized', 'Invalid or expired token', { 'www-authenticate': 'Bearer' });
      }
      log(`Auth unavailable: ${describe(error)}`);
      throw new ApiHttpError(503, 'auth_unavailable', 'Authentication service unavailable');
    }
    const user: RequestUser = { id: verified.userId, email: verified.email };
    if (mode === 'admin' && !(await isAdminUser(user))) {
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
  async function isAdminUser(user: RequestUser): Promise<boolean> {
    const auth = options.auth;
    if (!auth) {
      return false;
    }
    return resolveAdmin({ userId: user.id, email: user.email }, options.call, auth.adminEmails);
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
        const user = await authenticate(req, 'required');
        const isAdmin = user ? await isAdminUser(user) : false;
        sendJson(res, 200, { id: user?.id, email: user?.email ?? null, isAdmin }, corsOrigin);
        return;
      }
      if (method === 'GET' && path === '/api/me/export') {
        const user = await authenticate(req, 'required');
        enforceRateLimit(exportLimiter, user?.id ?? '');
        const result = await options.call('api_export_my_data', { userId: user?.id });
        if (result === null) {
          throw new ApiHttpError(404, 'not_found', 'Account not found');
        }
        sendJson(res, 200, result, corsOrigin, {
          'content-disposition': `attachment; filename="comp-pulse-data-${new Date().toISOString().slice(0, 10)}.json"`,
        });
        return;
      }
      if (method === 'GET' && path === '/api/stats') {
        await authenticate(req, 'admin');
        sendJson(res, 200, await options.call('api_dashboard_stats', {}), corsOrigin);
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
        const user = await authenticate(req, 'required');
        const body = await readJson(req, 64 * 1024);
        body['userId'] = user?.id;
        sendJson(res, 201, await options.call('api_add_comment', body), corsOrigin);
        return;
      }

      const detailMatch = /^\/api\/competitions\/([^/]+)$/.exec(path);
      if (method === 'GET' && detailMatch) {
        const competitionId = decodeURIComponent(detailMatch[1]);
        requireUuid(competitionId, 'competitionId');
        const user = await authenticate(req, 'optional');
        const result = await options.call('api_get_competition', {
          competitionId,
          userId: user?.id,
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
            const user = await authenticate(req, 'optional');
            const body = await readJson(req, maxBodyBytes);
            if (user) {
              body['userId'] = user.id;
            } else {
              delete body['userId'];
            }
            if (body['limit'] === undefined) {
              body['limit'] = DEFAULT_LIST_LIMIT;
            }
            sendJson(res, 200, await options.call('api_list_competitions', body), corsOrigin);
            return;
          }
          case '/api/tracking': {
            const user = await authenticate(req, 'required');
            const body = await readJson(req, maxBodyBytes);
            body['userId'] = user?.id;
            requireString(body, 'competitionId');
            requireString(body, 'state');
            sendJson(res, 200, await options.call('api_set_tracking', body), corsOrigin);
            return;
          }
          case '/api/me/delete': {
            const user = await authenticate(req, 'required');
            enforceRateLimit(deleteLimiter, user?.id ?? '');
            const body = await readJson(req, 4 * 1024);
            requireString(body, 'confirmEmail');
            if (user && (await isAdminUser(user))) {
              throw new ApiHttpError(
                409,
                'conflict',
                'Administrators cannot delete their own account. Remove your address from ADMIN_EMAILS and restart the API first.',
              );
            }
            sendJson(
              res,
              200,
              await options.call('api_delete_account', { userId: user?.id, confirmEmail: body['confirmEmail'] }),
              corsOrigin,
            );
            return;
          }
          case '/api/review/queue': {
            await authenticate(req, 'admin');
            const body = await readJson(req, maxBodyBytes);
            sendJson(res, 200, await options.call('api_review_queue', body), corsOrigin);
            return;
          }
          case '/api/review/action': {
            await authenticate(req, 'admin');
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireString(body, 'action');
            sendJson(res, 200, await options.call('api_review_competition', body), corsOrigin);
            return;
          }
          case '/api/review/delete': {
            await authenticate(req, 'admin');
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireUuid(body['competitionId'] as string, 'competitionId');
            sendJson(res, 200, await options.call('api_delete_competition', body), corsOrigin);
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
              html:
                typeof body['html'] === 'string'
                  ? body['html'].slice(0, MAX_CAPTURE_HTML_CHARS)
                  : undefined,
              capturedAt: new Date().toISOString(),
            };

            const job = jobs.start('capture', () =>
              capturePage(page, {
                llm,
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
            let question =
              typeof body['entryQuestion'] === 'string' ? body['entryQuestion'] : null;
            let answer = typeof body['entryAnswer'] === 'string' ? body['entryAnswer'] : null;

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
                question = question ?? competition.entryQuestion ?? null;
                answer = answer ?? competition.entryAnswer ?? null;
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
                { url: body['url'] as string, title, question, answer },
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

function isKnownPath(path: string): boolean {
  return (
    path.startsWith('/api/') &&
    (path === '/api/competitions/list' ||
      path === '/api/tracking' ||
      path === '/api/review/queue' ||
      path === '/api/review/action' ||
      path === '/api/review/delete' ||
      path === '/api/extension/capture' ||
      path === '/api/extension/enter' ||
      path === '/api/stats' ||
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

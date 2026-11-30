/**
 * ingest-api (:3200): the only service that writes. Draft ingestion routes need
 * the shared service key; user actions (review, tracking, comments, account
 * delete) keep JWT auth, admin checks and rate limits.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createAuthGuards, type AuthConfig } from './auth-guards';
import type { FunctionCaller } from './db';
import {
  ApiHttpError,
  DEFAULT_ALLOWED_ORIGINS,
  corsHeaders,
  isAllowedOrigin,
  readJson,
  requireString,
  requireUuid,
  sendJson,
  toHttpError,
} from './http-kit';
import { validateIngestRequest } from './ingest-validate';
import { createRateLimiter } from './rate-limit';
import { checkServiceKey } from './service-key';

export interface IngestApiServerOptions {
  readonly call: FunctionCaller['call'];
  /** Token verifier and admin allowlist. Without it, user routes answer 503. */
  readonly auth?: AuthConfig;
  /** Shared secret for /api/ingest/*. Unset means those routes answer 503. */
  readonly serviceKey?: string;
  readonly allowedOrigins?: readonly string[];
  /** Per-user limit for account delete. Default 5 per 10 minutes. */
  readonly accountRateLimit?: { readonly limit: number; readonly windowMs: number; readonly now?: () => number };
  readonly maxBodyBytes?: number;
  readonly log?: (message: string) => void;
}

/** Drafts carry up to 768 floats plus entry questions. */
const DRAFT_BODY_LIMIT = 2_000_000;

const KNOWN_PATHS = new Set([
  '/api/health',
  '/api/ingest/drafts',
  '/api/ingest/forum-source',
  '/api/ingest/gaps',
  '/api/review/action',
  '/api/review/delete',
  '/api/tracking',
  '/api/comments',
  '/api/me/delete',
]);

export function createIngestApiServer(options: IngestApiServerOptions): Server {
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const { requireUser, requireAdmin, isAdmin, enforceRateLimit } = createAuthGuards({
    auth: options.auth,
    call: options.call,
    log,
  });
  const deleteLimiter = createRateLimiter({
    limit: options.accountRateLimit?.limit ?? 5,
    windowMs: options.accountRateLimit?.windowMs ?? 10 * 60_000,
    now: options.accountRateLimit?.now,
  });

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
    const corsOrigin = typeof origin === 'string' && isAllowedOrigin(origin, allowedOrigins) ? origin : null;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(corsOrigin));
      res.end();
      return;
    }

    try {
      const method = req.method ?? 'GET';
      const path = url.pathname;

      if (method === 'GET' && path === '/api/health') {
        sendJson(res, 200, { status: 'ok' }, corsOrigin);
        return;
      }

      if (method === 'POST') {
        switch (path) {
          case '/api/ingest/drafts': {
            checkServiceKey(req, options.serviceKey);
            const body = await readJson(req, Math.max(maxBodyBytes, DRAFT_BODY_LIMIT));
            const header = req.headers['idempotency-key'];
            const payload = validateIngestRequest(body, typeof header === 'string' ? header : undefined);
            sendJson(res, 200, await options.call('api_ingest_competition', payload), corsOrigin);
            return;
          }
          case '/api/ingest/forum-source': {
            checkServiceKey(req, options.serviceKey);
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireUuid(body['competitionId'] as string, 'competitionId');
            const { competitionId, forumSlug, forumName, threadUrl, threadTitle } = body;
            sendJson(
              res,
              200,
              await options.call('api_attach_forum_source', {
                competitionId,
                forumSlug,
                forumName,
                threadUrl,
                threadTitle,
              }),
              corsOrigin,
            );
            return;
          }
          case '/api/ingest/gaps': {
            checkServiceKey(req, options.serviceKey);
            const body = await readJson(req, Math.max(maxBodyBytes, DRAFT_BODY_LIMIT));
            requireString(body, 'competitionId');
            requireUuid(body['competitionId'] as string, 'competitionId');
            if (typeof body['draft'] !== 'object' || body['draft'] === null || Array.isArray(body['draft'])) {
              throw new ApiHttpError(400, 'invalid_request', '"draft" must be an object');
            }
            sendJson(
              res,
              200,
              await options.call('api_fill_competition_gaps', {
                competitionId: body['competitionId'],
                draft: body['draft'],
              }),
              corsOrigin,
            );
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
          case '/api/tracking': {
            const user = await requireUser(req);
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireString(body, 'state');
            sendJson(res, 200, await options.call('api_set_tracking', { ...body, userId: user.userId }), corsOrigin);
            return;
          }
          case '/api/comments': {
            const user = await requireUser(req);
            const body = await readJson(req, 64 * 1024);
            sendJson(res, 201, await options.call('api_add_comment', { ...body, userId: user.userId }), corsOrigin);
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
          default:
            break;
        }
      }

      if (KNOWN_PATHS.has(path)) {
        throw new ApiHttpError(405, 'method_not_allowed', 'Use the documented method for this endpoint');
      }
      throw new ApiHttpError(404, 'not_found', `No route for ${method} ${path}`);
    } catch (error) {
      const { status, code, message } = toHttpError(error, log);
      const headers = error instanceof ApiHttpError ? error.headers : {};
      sendJson(res, status, { error: { code, message } }, corsOrigin, headers);
    }
  }
}

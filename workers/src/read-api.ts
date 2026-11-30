/**
 * read-api (:3300): every query route. It holds a FunctionCaller restricted to
 * READ_FUNCTIONS, so it cannot write even by mistake.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { DEFAULT_LIST_LIMIT } from '@comp-pulse/shared-models';
import { createAuthGuards, type AuthConfig } from './auth-guards';
import type { FunctionCaller } from './db';
import {
  ApiHttpError,
  DEFAULT_ALLOWED_ORIGINS,
  corsHeaders,
  describe,
  isAllowedOrigin,
  readJson,
  requireUuid,
  sendJson,
  toHttpError,
} from './http-kit';
import { createRateLimiter } from './rate-limit';

export interface ReadApiServerOptions {
  readonly call: FunctionCaller['call'];
  /** Token verifier and admin allowlist. Without it, protected routes answer 503. */
  readonly auth?: AuthConfig;
  /** Public browser config served at GET /api/config. */
  readonly publicConfig?: { readonly supabaseUrl: string; readonly supabaseAnonKey: string };
  readonly allowedOrigins?: readonly string[];
  /** Per-user limit for account export. Default 5 per 10 minutes. */
  readonly accountRateLimit?: { readonly limit: number; readonly windowMs: number; readonly now?: () => number };
  readonly maxBodyBytes?: number;
  readonly log?: (message: string) => void;
}

export function createReadApiServer(options: ReadApiServerOptions): Server {
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const { requireUser, optionalUser, requireAdmin, isAdmin, enforceRateLimit } = createAuthGuards({
    auth: options.auth,
    call: options.call,
    log,
  });
  const exportLimiter = createRateLimiter({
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

      if (method === 'POST' && path === '/api/competitions/list') {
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
      if (method === 'POST' && path === '/api/review/queue') {
        await requireAdmin(req);
        const body = await readJson(req, maxBodyBytes);
        sendJson(res, 200, await options.call('api_review_queue', body), corsOrigin);
        return;
      }

      if (isKnownPath(path)) {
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

const KNOWN_PATHS = new Set([
  '/api/health',
  '/api/config',
  '/api/me',
  '/api/me/export',
  '/api/stats',
  '/api/label-suggestions',
  '/api/labels',
  '/api/competition-types',
  '/api/forums',
  '/api/competitions/list',
  '/api/review/queue',
]);

function isKnownPath(path: string): boolean {
  return KNOWN_PATHS.has(path) || /^\/api\/competitions\/[^/]+$/.test(path);
}

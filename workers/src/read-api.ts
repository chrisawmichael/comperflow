/**
 * read-api (:3300): every query route. It holds a FunctionCaller restricted to
 * READ_FUNCTIONS, so it cannot write even by mistake.
 */
import type { Server } from 'node:http';
import { DEFAULT_LIST_LIMIT } from '@comperflow/shared-models';
import { createAuthGuards, enforceRateLimit, type AuthConfig } from './auth-guards';
import type { FunctionCaller } from './db';
import {
  ApiHttpError,
  createJsonService,
  describe,
  readJson,
  requireString,
  requireUuid,
  type Route,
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
  const { call } = options;
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const { requireUser, optionalUser, requireAdmin, isAdmin } = createAuthGuards({
    auth: options.auth,
    call,
    log,
  });
  const exportLimiter = createRateLimiter({
    limit: options.accountRateLimit?.limit ?? 5,
    windowMs: options.accountRateLimit?.windowMs ?? 10 * 60_000,
    now: options.accountRateLimit?.now,
  });

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/health',
      async handle(ctx) {
        try {
          return { status: 'ok', stats: await call<Record<string, unknown>>('api_dashboard_stats', {}) };
        } catch (error) {
          log(`Health check failed: ${describe(error)}`);
          return ctx.json(503, { status: 'degraded', database: 'unavailable' });
        }
      },
    },
    {
      method: 'GET',
      path: '/api/config',
      handle() {
        if (!options.publicConfig) {
          throw new ApiHttpError(503, 'auth_unavailable', 'Sign-in is not configured on this server');
        }
        return options.publicConfig;
      },
    },
    {
      method: 'GET',
      path: '/api/me',
      async handle({ req }) {
        const user = await requireUser(req);
        return { id: user.userId, email: user.email, isAdmin: await isAdmin(user) };
      },
    },
    {
      method: 'GET',
      path: '/api/me/export',
      async handle(ctx) {
        const { userId } = await requireUser(ctx.req);
        enforceRateLimit(exportLimiter, userId);
        const result = await call('api_export_my_data', { userId });
        if (result === null) {
          throw new ApiHttpError(404, 'not_found', 'Account not found');
        }
        return ctx.json(200, result, {
          'content-disposition': `attachment; filename="comperflow-data-${new Date().toISOString().slice(0, 10)}.json"`,
        });
      },
    },
    {
      method: 'GET',
      path: '/api/stats',
      async handle({ req }) {
        await requireAdmin(req);
        return call('api_dashboard_stats', {});
      },
    },
    {
      method: 'GET',
      path: '/api/label-suggestions',
      async handle({ req }) {
        await requireAdmin(req);
        return call('api_label_suggestions', {});
      },
    },
    { method: 'GET', path: '/api/labels', handle: () => call('api_list_labels', {}) },
    { method: 'GET', path: '/api/competition-types', handle: () => call('api_list_competition_types', {}) },
    { method: 'GET', path: '/api/forums', handle: () => call('api_list_forums', {}) },
    {
      method: 'GET',
      path: /^\/api\/competitions\/([^/]+)$/,
      async handle({ req, params: [competitionId] }) {
        requireUuid(competitionId, 'competitionId');
        const user = await optionalUser(req);
        const result = await call('api_get_competition', { competitionId, userId: user?.userId });
        if (result === null) {
          throw new ApiHttpError(404, 'not_found', 'Competition not found');
        }
        return result;
      },
    },
    {
      method: 'POST',
      path: '/api/competitions/list',
      async handle({ req }) {
        const user = await optionalUser(req);
        // A client-supplied userId never survives: only the verified one is sent.
        const { userId: _clientUserId, ...rest } = await readJson(req, maxBodyBytes);
        return call('api_list_competitions', {
          ...rest,
          limit: rest['limit'] === undefined ? DEFAULT_LIST_LIMIT : rest['limit'],
          ...(user ? { userId: user.userId } : {}),
        });
      },
    },
    {
      method: 'POST',
      path: '/api/competitions/summary',
      async handle({ req }) {
        const user = await optionalUser(req);
        // The list's filters, no rows. A client-supplied userId never survives; sort and paging mean nothing here.
        const { userId: _clientUserId, sort: _sort, sortDirection: _direction, limit: _limit, offset: _offset, ...filters } =
          await readJson(req, maxBodyBytes);
        return call('api_competitions_summary', { ...filters, ...(user ? { userId: user.userId } : {}) });
      },
    },
    {
      method: 'POST',
      path: '/api/review/reports',
      async handle({ req }) {
        await requireAdmin(req);
        return call('api_review_reports', await readJson(req, maxBodyBytes));
      },
    },
    {
      method: 'POST',
      path: '/api/review/captures',
      async handle({ req }) {
        await requireAdmin(req);
        return call('api_review_captures', await readJson(req, maxBodyBytes));
      },
    },
    {
      method: 'POST',
      path: '/api/review/competition-captures',
      async handle({ req }) {
        await requireAdmin(req);
        const body = await readJson(req, maxBodyBytes);
        const competitionId = requireString(body, 'competitionId');
        requireUuid(competitionId, 'competitionId');
        return call('api_competition_captures', { competitionId });
      },
    },
    {
      method: 'POST',
      path: '/api/review/capture-page',
      async handle({ req }) {
        await requireAdmin(req);
        const body = await readJson(req, maxBodyBytes);
        const id = requireString(body, 'id');
        requireUuid(id, 'id');
        const result = await call('api_get_capture_page', { id });
        if (result === null || result === undefined) {
          throw new ApiHttpError(404, 'not_found', 'Capture not found');
        }
        return result;
      },
    },
    {
      method: 'POST',
      path: '/api/review/queue',
      async handle({ req }) {
        await requireAdmin(req);
        return call('api_review_queue', await readJson(req, maxBodyBytes));
      },
    },
  ];

  return createJsonService({ routes, allowedOrigins: options.allowedOrigins, log });
}

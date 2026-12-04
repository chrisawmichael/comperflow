/**
 * ingest-api (:3200): the only service that writes. Draft ingestion routes need
 * the shared service key; user actions (review, tracking, comments, account
 * delete) keep JWT auth, admin checks and rate limits.
 */
import type { Server } from 'node:http';
import { createAuthGuards, enforceRateLimit, type AuthConfig } from './auth-guards';
import type { FunctionCaller } from './db';
import {
  ApiHttpError,
  createJsonService,
  readJson,
  requireString,
  requireUuid,
  type Route,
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
  /** Per-user limit for reports. Default 10 per 10 minutes. */
  readonly reportRateLimit?: { readonly limit: number; readonly windowMs: number; readonly now?: () => number };
  readonly maxBodyBytes?: number;
  readonly log?: (message: string) => void;
}

/** Drafts carry up to 768 floats plus entry questions. */
const DRAFT_BODY_LIMIT = 2_000_000;

/** The only fields of a capture report event that reach the database. */
const CAPTURE_EVENT_KEYS = [
  'id',
  'pageUrl',
  'pageTitle',
  'entryUrl',
  'pageType',
  'pageReason',
  'pageSignals',
  'capturedAt',
  'status',
  'attempts',
  'error',
  'competitions',
  'warnings',
  'pageText',
  'updatedAt',
] as const;
export function createIngestApiServer(options: IngestApiServerOptions): Server {
  const { call } = options;
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;
  const { requireUser, requireAdmin, isAdmin } = createAuthGuards({ auth: options.auth, call, log });
  const deleteLimiter = createRateLimiter({
    limit: options.accountRateLimit?.limit ?? 5,
    windowMs: options.accountRateLimit?.windowMs ?? 10 * 60_000,
    now: options.accountRateLimit?.now,
  });
  const reportLimiter = createRateLimiter({
    limit: options.reportRateLimit?.limit ?? 10,
    windowMs: options.reportRateLimit?.windowMs ?? 10 * 60_000,
    now: options.reportRateLimit?.now,
  });
  const draftBodyLimit = Math.max(maxBodyBytes, DRAFT_BODY_LIMIT);

  const routes: Route[] = [
    { method: 'GET', path: '/api/health', handle: () => ({ status: 'ok' }) },
    {
      method: 'POST',
      path: '/api/ingest/drafts',
      async handle({ req }) {
        checkServiceKey(req, options.serviceKey);
        const body = await readJson(req, draftBodyLimit);
        return call('api_ingest_competition', validateIngestRequest(body));
      },
    },
    {
      method: 'POST',
      path: '/api/ingest/gaps',
      async handle({ req }) {
        checkServiceKey(req, options.serviceKey);
        const body = await readJson(req, draftBodyLimit);
        const competitionId = requireString(body, 'competitionId');
        requireUuid(competitionId, 'competitionId');
        if (typeof body['draft'] !== 'object' || body['draft'] === null || Array.isArray(body['draft'])) {
          throw new ApiHttpError(400, 'invalid_request', '"draft" must be an object');
        }
        return call('api_fill_competition_gaps', { competitionId, draft: body['draft'] });
      },
    },
    {
      method: 'POST',
      path: '/api/ingest/captures',
      async handle({ req }) {
        checkServiceKey(req, options.serviceKey);
        const body = await readJson(req, draftBodyLimit);
        requireUuid(requireString(body, 'id'), 'id');
        requireString(body, 'pageUrl');
        requireString(body, 'status');
        requireString(body, 'updatedAt');
        if (typeof body['attempts'] !== 'number' || !Number.isFinite(body['attempts'])) {
          throw new ApiHttpError(400, 'invalid_request', '"attempts" must be a number');
        }
        const event: Record<string, unknown> = {};
        for (const key of CAPTURE_EVENT_KEYS) {
          if (body[key] !== undefined) {
            event[key] = body[key];
          }
        }
        return call('api_report_capture', event);
      },
    },
    {
      method: 'POST',
      path: '/api/ingest/captures/clear',
      async handle({ req }) {
        checkServiceKey(req, options.serviceKey);
        const body = await readJson(req, maxBodyBytes);
        const id = requireString(body, 'id');
        requireUuid(id, 'id');
        return call('api_clear_capture', { id });
      },
    },
    {
      method: 'POST',
      path: '/api/review/action',
      async handle({ req }) {
        await requireAdmin(req);
        const body = await readJson(req, maxBodyBytes);
        requireString(body, 'competitionId');
        requireString(body, 'action');
        return call('api_review_competition', body);
      },
    },
    {
      method: 'POST',
      path: '/api/review/delete',
      async handle({ req }) {
        await requireAdmin(req);
        const body = await readJson(req, maxBodyBytes);
        requireUuid(requireString(body, 'competitionId'), 'competitionId');
        return call('api_delete_competition', body);
      },
    },
    {
      method: 'POST',
      path: '/api/tracking',
      async handle({ req }) {
        const user = await requireUser(req);
        const body = await readJson(req, maxBodyBytes);
        requireString(body, 'competitionId');
        requireString(body, 'state');
        return call('api_set_tracking', { ...body, userId: user.userId });
      },
    },
    {
      method: 'POST',
      path: '/api/comments',
      async handle(ctx) {
        const user = await requireUser(ctx.req);
        const body = await readJson(ctx.req, 64 * 1024);
        return ctx.json(201, await call('api_add_comment', { ...body, userId: user.userId }));
      },
    },
    {
      method: 'POST',
      path: '/api/reports',
      async handle(ctx) {
        const user = await requireUser(ctx.req);
        enforceRateLimit(reportLimiter, user.userId);
        const body = await readJson(ctx.req, 4 * 1024);
        requireUuid(requireString(body, 'competitionId'), 'competitionId');
        requireString(body, 'reason');
        return ctx.json(201, await call('api_report_competition', { ...body, userId: user.userId }));
      },
    },
    {
      method: 'POST',
      path: '/api/review/report',
      async handle({ req }) {
        const admin = await requireAdmin(req);
        const body = await readJson(req, maxBodyBytes);
        requireUuid(requireString(body, 'reportId'), 'reportId');
        requireString(body, 'status');
        return call('api_resolve_report', { ...body, userId: admin.userId });
      },
    },
    {
      method: 'POST',
      path: '/api/me/delete',
      async handle({ req }) {
        const user = await requireUser(req);
        enforceRateLimit(deleteLimiter, user.userId);
        const body = await readJson(req, 4 * 1024);
        const confirmEmail = requireString(body, 'confirmEmail');
        if (await isAdmin(user)) {
          throw new ApiHttpError(
            409,
            'conflict',
            'Administrators cannot delete their own account. Remove your address from ADMIN_EMAILS and restart the API first.',
          );
        }
        return call('api_delete_account', { userId: user.userId, confirmEmail });
      },
    },
  ];

  return createJsonService({ routes, allowedOrigins: options.allowedOrigins, log });
}

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { DEFAULT_LIST_LIMIT } from '@comp-pulse/shared-models';
import type { FunctionCaller, SqlFunction } from './db';

export interface ApiServerOptions {
  readonly call: FunctionCaller['call'];
  readonly allowedOrigins?: readonly string[];
  readonly log?: (message: string) => void;
  readonly maxBodyBytes?: number;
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
  ) {
    super(message);
    this.name = 'ApiHttpError';
  }
}

export function createApiServer(options: ApiServerOptions): Server {
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
  const log = options.log ?? (() => undefined);
  const maxBodyBytes = options.maxBodyBytes ?? 1_000_000;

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
    const corsOrigin = typeof origin === 'string' && allowedOrigins.includes(origin) ? origin : null;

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

      if (method === 'GET' && path === '/api/stats') {
        sendJson(res, 200, await options.call('api_dashboard_stats', {}), corsOrigin);
        return;
      }

      if (method === 'GET' && path === '/api/categories') {
        sendJson(res, 200, await options.call('api_list_categories', {}), corsOrigin);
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

      if (method === 'POST' && path === '/api/comments') {
        const body = await readJson(req, 64 * 1024);
        sendJson(res, 201, await options.call('api_add_comment', body), corsOrigin);
        return;
      }

      const detailMatch = /^\/api\/competitions\/([^/]+)$/.exec(path);
      if (method === 'GET' && detailMatch) {
        const competitionId = decodeURIComponent(detailMatch[1]);
        requireUuid(competitionId, 'competitionId');
        const result = await options.call('api_get_competition', {
          competitionId,
          userId: url.searchParams.get('userId') ?? undefined,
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
            const body = await readJson(req, maxBodyBytes);
            if (body['limit'] === undefined) {
              body['limit'] = DEFAULT_LIST_LIMIT;
            }
            sendJson(res, 200, await options.call('api_list_competitions', body), corsOrigin);
            return;
          }
          case '/api/tracking': {
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'userId');
            requireString(body, 'competitionId');
            requireString(body, 'state');
            sendJson(res, 200, await options.call('api_set_tracking', body), corsOrigin);
            return;
          }
          case '/api/review/queue': {
            const body = await readJson(req, maxBodyBytes);
            sendJson(res, 200, await options.call('api_review_queue', body), corsOrigin);
            return;
          }
          case '/api/review/action': {
            const body = await readJson(req, maxBodyBytes);
            requireString(body, 'competitionId');
            requireString(body, 'action');
            sendJson(res, 200, await options.call('api_review_competition', body), corsOrigin);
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
      sendJson(res, status, { error: { code, message } }, corsOrigin);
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
      path === '/api/stats' ||
      path === '/api/dedup-events' ||
      path === '/api/health' ||
      /^\/api\/competitions\/[^/]+$/.test(path))
  );
}

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
  };
  if (origin) {
    headers['access-control-allow-origin'] = origin;
    headers['vary'] = 'Origin';
  }
  return headers;
}

function sendJson(res: ServerResponse, status: number, body: unknown, origin: string | null): void {
  const payload = JSON.stringify(body ?? null);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...corsHeaders(origin),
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

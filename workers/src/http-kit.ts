/**
 * HTTP helpers shared by the read, ingest and capture services: error type,
 * JSON in/out, CORS, error mapping, and the route-table server
 * (`createJsonService`) and process runner (`runService`) the three services
 * are built on.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:4200',
  'http://127.0.0.1:4200',
  'http://localhost:4300',
  'http://127.0.0.1:4300',
];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ApiHttpError extends Error {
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

/**
 * Chrome extensions call from `chrome-extension://<id>`, and the id differs per
 * unpacked install, so those origins are accepted without being enumerated.
 * Only services the extension talks to opt in with `allowExtension`.
 */
export function isAllowedOrigin(
  origin: string,
  allowedOrigins: readonly string[],
  allowExtension = false,
): boolean {
  return allowedOrigins.includes(origin) || (allowExtension && origin.startsWith('chrome-extension://'));
}

export function corsHeaders(origin: string | null): Record<string, string> {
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

export function sendJson(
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

export async function readJson(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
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

/** Returns `body[key]` unchanged when it is a non-blank string; throws 400 otherwise. */
export function requireString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ApiHttpError(400, 'invalid_request', `"${key}" is required`);
  }
  return value;
}

export function requireUuid(value: string, key: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new ApiHttpError(400, 'invalid_request', `"${key}" must be a UUID`);
  }
}

export function toHttpError(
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

export function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A non-default JSON reply. Handlers get one from `ctx.json`; any other return value is sent as a 200 body. */
export class JsonReply {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly headers: Record<string, string> = {},
  ) {}
}

export interface RouteContext {
  readonly req: IncomingMessage;
  readonly url: URL;
  /** Capture groups of a RegExp path, URI-decoded. Empty for string paths. */
  readonly params: readonly string[];
  /** Reply with a status other than 200, or with extra headers. */
  json(status: number, body: unknown, headers?: Record<string, string>): JsonReply;
}

export interface Route {
  readonly method: 'GET' | 'POST';
  /** A string matches the pathname exactly; a RegExp is tested against it and its groups become `params`. */
  readonly path: string | RegExp;
  /** Returns the 200 JSON body, or a `ctx.json(...)` reply. Throw ApiHttpError for failures. */
  handle(ctx: RouteContext): Promise<unknown> | unknown;
}

export interface JsonServiceOptions {
  readonly routes: readonly Route[];
  readonly allowedOrigins?: readonly string[];
  /** Accept `chrome-extension://` origins (services the extension calls). */
  readonly allowExtension?: boolean;
  readonly log?: (message: string) => void;
}

/**
 * Builds a node:http server from a route list. It owns what every service
 * repeats: URL parsing, CORS, OPTIONS 204, the error envelope, 405 when the
 * path exists under another method, and 404 otherwise.
 */
export function createJsonService(options: JsonServiceOptions): Server {
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS;
  const log = options.log ?? (() => undefined);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const origin = req.headers.origin;
    const corsOrigin =
      typeof origin === 'string' && isAllowedOrigin(origin, allowedOrigins, options.allowExtension) ? origin : null;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(corsOrigin));
      res.end();
      return;
    }
    try {
      const method = req.method ?? 'GET';
      const path = url.pathname;
      let pathMatched = false;
      for (const route of options.routes) {
        const match = typeof route.path === 'string' ? (route.path === path ? [] : null) : route.path.exec(path);
        if (!match) {
          continue;
        }
        pathMatched = true;
        if (route.method !== method) {
          continue;
        }
        const params = typeof route.path === 'string' ? [] : match.slice(1).map(decodeURIComponent);
        const reply = await route.handle({
          req,
          url,
          params,
          json: (status, body, headers) => new JsonReply(status, body, headers),
        });
        if (reply instanceof JsonReply) {
          sendJson(res, reply.status, reply.body, corsOrigin, reply.headers);
        } else {
          sendJson(res, 200, reply, corsOrigin);
        }
        return;
      }
      if (pathMatched) {
        throw new ApiHttpError(405, 'method_not_allowed', 'Use the documented method for this endpoint');
      }
      throw new ApiHttpError(404, 'not_found', `No route for ${method} ${path}`);
    } catch (error) {
      const { status, code, message } = toHttpError(error, log);
      const headers = error instanceof ApiHttpError ? error.headers : {};
      sendJson(res, status, { error: { code, message } }, corsOrigin, headers);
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
}

/** Port from an environment variable, or `fallback` when unset or not a positive integer. */
export function resolvePort(envName: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[envName] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface RunServiceOptions {
  /** Service name for the "listening" line, e.g. `read-api`. */
  readonly name: string;
  readonly port: number;
  readonly host: string;
  /** Called with the bound port once listening, for extra start-up output or work. */
  readonly onListening?: (port: number) => void;
  /** Cleanup after the server stops accepting connections (close pools, stop timers). */
  readonly onShutdown?: () => void | Promise<void>;
}

/** Starts listening and exits cleanly on SIGINT/SIGTERM. Used by the three *-server.ts entry points. */
export function runService(server: Server, options: RunServiceOptions): void {
  server.listen(options.port, options.host, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : options.port;
    console.log(`Comp-Pulse ${options.name} listening on http://${options.host}:${actualPort}`);
    options.onListening?.(actualPort);
  });
  async function shutdown(signal: string): Promise<void> {
    console.log(`Received ${signal}, shutting down.`);
    server.close();
    await options.onShutdown?.();
    process.exit(0);
  }
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

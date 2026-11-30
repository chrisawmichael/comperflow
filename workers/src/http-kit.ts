/**
 * HTTP helpers shared by the read, ingest and capture services: error type,
 * JSON in/out, CORS and error mapping. Logic moved from api.ts.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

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

export function requireString(body: Record<string, unknown>, key: string): void {
  if (typeof body[key] !== 'string' || (body[key] as string).trim() === '') {
    throw new ApiHttpError(400, 'invalid_request', `"${key}" is required`);
  }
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

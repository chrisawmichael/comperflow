/**
 * Request guards shared by the read and ingest services: Bearer-token
 * verification, admin check and per-user rate limiting. Logic moved from api.ts.
 */
import type { IncomingMessage } from 'node:http';
import { AuthError, resolveAdmin, type AuthUser, type TokenVerifier } from './auth';
import type { FunctionCaller } from './db';
import { ApiHttpError, describe } from './http-kit';
import type { RateLimiter } from './rate-limit';

export interface AuthConfig {
  readonly verifier: TokenVerifier;
  readonly adminEmails: readonly string[];
}

export interface AuthGuards {
  requireUser(req: IncomingMessage): Promise<AuthUser>;
  optionalUser(req: IncomingMessage): Promise<AuthUser | null>;
  requireAdmin(req: IncomingMessage): Promise<AuthUser>;
  isAdmin(user: AuthUser): Promise<boolean>;
}

/** Takes one token for `key` from `limiter`; throws 429 with Retry-After when the window is spent. */
export function enforceRateLimit(limiter: RateLimiter, key: string): void {
  const result = limiter.take(key);
  if (!result.allowed) {
    throw new ApiHttpError(429, 'rate_limited', 'Too many requests, try again later', {
      'retry-after': String(result.retryAfterSeconds),
    });
  }
}

export function createAuthGuards(options: {
  readonly auth?: AuthConfig;
  readonly call: FunctionCaller['call'];
  readonly log: (message: string) => void;
}): AuthGuards {
  const { auth, call, log } = options;

  /** Verifies the Bearer token. The only place that parses the header and maps verifier errors. */
  async function requireUser(req: IncomingMessage): Promise<AuthUser> {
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
    if (!auth) {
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

  function isAdmin(user: AuthUser): Promise<boolean> {
    return auth ? resolveAdmin(user, call, auth.adminEmails) : Promise.resolve(false);
  }

  async function requireAdmin(req: IncomingMessage): Promise<AuthUser> {
    const user = await requireUser(req);
    if (!(await isAdmin(user))) {
      throw new ApiHttpError(403, 'forbidden', 'Administrator access is required');
    }
    return user;
  }

  return { requireUser, optionalUser, requireAdmin, isAdmin };
}

import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { FunctionCaller } from './db';

export interface AuthUser {
  readonly userId: string;
  readonly email: string | null;
}

export interface TokenVerifier {
  verify(token: string): Promise<AuthUser>;
}

export type AuthErrorCode = 'unauthorized' | 'auth_unavailable';

export class AuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Trim, lowercase, and treat googlemail.com as gmail.com (one Google mailbox). */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase().replace(/@googlemail\.com$/, '@gmail.com');
}

/** Parses a comma, semicolon or whitespace separated list into normalised addresses. */
export function parseAdminEmails(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(/[,;\s]+/)
    .map(normaliseEmail)
    .filter((email) => email !== '');
}

export interface JwtVerifierOptions {
  readonly supabaseUrl: string;
  /** Injected key set, used by tests instead of the remote JWKS. */
  readonly keys?: JWTVerifyGetKey;
}

export function createJwtVerifier(options: JwtVerifierOptions): TokenVerifier {
  const base = options.supabaseUrl.replace(/\/+$/, '');
  const issuer = `${base}/auth/v1`;
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return {
    async verify(token: string): Promise<AuthUser> {
      let payload;
      try {
        ({ payload } = await jwtVerify(token, keys, {
          algorithms: ['ES256', 'RS256'],
          issuer,
          audience: 'authenticated',
        }));
      } catch (error) {
        throw mapJoseError(error);
      }
      const sub = payload.sub;
      if (payload['role'] !== 'authenticated' || typeof sub !== 'string' || !UUID_PATTERN.test(sub)) {
        throw new AuthError('unauthorized', 'invalid token');
      }
      const email = typeof payload['email'] === 'string' && payload['email'] !== '' ? payload['email'] : null;
      return { userId: sub, email };
    },
  };
}

/** Failures that mean the caller's token is bad. Anything else is the verifier or its key source failing. */
const TOKEN_FAULTS = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWSSignatureVerificationFailed,
  errors.JWSInvalid,
  errors.JWTInvalid,
  errors.JOSEAlgNotAllowed,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
  errors.JOSENotSupported,
] as const;
function mapJoseError(error: unknown): AuthError {
  return TOKEN_FAULTS.some((fault) => error instanceof fault)
    ? new AuthError('unauthorized', 'invalid token')
    : new AuthError('auth_unavailable', 'authentication service unavailable');
}
interface AuthIdentity {
  readonly id: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
}

/**
 * True only when the database confirms the email, the token email matches the database email,
 * and that address is on the allowlist. The JWT user_metadata is never consulted.
 */
export async function resolveAdmin(
  user: AuthUser,
  call: FunctionCaller['call'],
  adminEmails: readonly string[],
): Promise<boolean> {
  if (adminEmails.length === 0 || !user.email) {
    return false;
  }
  const identity = await call<AuthIdentity | null>('api_auth_identity', { userId: user.userId });
  if (!identity || identity.emailVerified !== true || !identity.email) {
    return false;
  }
  const dbEmail = normaliseEmail(identity.email);
  return dbEmail === normaliseEmail(user.email) && adminEmails.includes(dbEmail);
}

/** HTTP client for the few reads capture-api needs from read-api. */
import type { EntryQuestion } from '@comp-pulse/shared-models';
import { ApiHttpError } from './http-kit';

export interface CompetitionDetail {
  readonly competition?: {
    readonly title?: string;
    readonly promoter?: string | null;
    readonly termsUrl?: string | null;
    readonly entryQuestions?: readonly EntryQuestion[];
  };
}

export interface ReadClientUser {
  readonly id: string;
  readonly email: string;
  readonly isAdmin: boolean;
}

export interface ReadClient {
  getCompetition(competitionId: string): Promise<CompetitionDetail | null>;
  /** Resolves the caller from their bearer token. Throws ApiHttpError 401, 403 or 503. */
  me(authorization: string | undefined): Promise<ReadClientUser>;
}

export interface ReadClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export function createReadClient(options: ReadClientOptions): ReadClient {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function get(path: string, authorization?: string): Promise<Response> {
    try {
      return await doFetch(`${base}${path}`, {
        headers: authorization ? { authorization } : {},
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new ApiHttpError(
        503,
        'read_api_unavailable',
        `read-api is unreachable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    async getCompetition(competitionId) {
      const response = await get(`/api/competitions/${encodeURIComponent(competitionId)}`);
      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new ApiHttpError(503, 'read_api_unavailable', `read-api answered ${response.status}`);
      }
      return (await response.json()) as CompetitionDetail;
    },
    async me(authorization) {
      if (!authorization) {
        throw new ApiHttpError(401, 'unauthorized', 'Sign in to continue', { 'www-authenticate': 'Bearer' });
      }
      const response = await get('/api/me', authorization);
      if (response.status === 401) {
        throw new ApiHttpError(401, 'unauthorized', 'Invalid or expired token', { 'www-authenticate': 'Bearer' });
      }
      if (response.status === 403) {
        throw new ApiHttpError(403, 'forbidden', 'Administrator access is required');
      }
      if (!response.ok) {
        throw new ApiHttpError(503, 'auth_unavailable', 'Authentication service unavailable');
      }
      return (await response.json()) as ReadClientUser;
    },
  };
}

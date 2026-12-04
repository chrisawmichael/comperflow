/**
 * HTTP client for ingest-api's service-key routes. capture-api has no database
 * connection, so every write goes through here.
 */
import type { CaptureReportEvent, IngestCompetitionPayload, IngestCompetitionResponse } from '@comperflow/shared-models';

export interface IngestClientOptions {
  readonly baseUrl: string;
  /** Sent as `x-service-key`. When undefined, ingest-api answers 503 or 401 and the call is retryable. */
  readonly serviceKey?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/** Statuses worth retrying: the request may succeed later without changing. */
const RETRYABLE_STATUSES = new Set([401, 403, 408, 429]);

export class IngestClientError extends Error {
  /** HTTP status, or 0 when ingest-api could not be reached. */
  constructor(
    readonly status: number,
    message: string,
    readonly retryable: boolean,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'IngestClientError';
  }
}

export interface FillGapsPayload {
  readonly competitionId: string;
  readonly draft: unknown;
}

export interface IngestClient {
  postDraft(payload: IngestCompetitionPayload): Promise<IngestCompetitionResponse>;
  fillGaps(payload: FillGapsPayload): Promise<{ readonly filled: readonly string[] }>;
  /** Upserts the capture's report row (ingest-api ignores events older than the stored one). */
  reportCapture(event: CaptureReportEvent): Promise<unknown>;
  /** Deletes the capture's report row. */
  clearCapture(id: string): Promise<unknown>;
}

export function isRetryableStatus(status: number): boolean {
  return status === 0 || status >= 500 || RETRYABLE_STATUSES.has(status);
}

export function createIngestClient(options: IngestClientOptions): IngestClient {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 30_000;

  async function post<T>(path: string, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(options.serviceKey ? { 'x-service-key': options.serviceKey } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new IngestClientError(
        0,
        `ingest-api is unreachable: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    }
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text === '' ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const error = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
      throw new IngestClientError(
        response.status,
        error?.message ?? `ingest-api answered ${response.status}`,
        isRetryableStatus(response.status),
        error?.code ?? null,
      );
    }
    return parsed as T;
  }

  return {
    postDraft: (payload) => post<IngestCompetitionResponse>('/api/ingest/drafts', payload),
    fillGaps: (payload) => post<{ filled: string[] }>('/api/ingest/gaps', payload),
    reportCapture: (event) => post<unknown>('/api/ingest/captures', event),
    clearCapture: (id) => post<unknown>('/api/ingest/captures/clear', { id }),
  };
}

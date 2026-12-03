import {
  DEFAULT_LM_STUDIO_CHAT_MODEL,
  DEFAULT_LM_STUDIO_EMBEDDING_MODEL,
  DEFAULT_LM_STUDIO_HOST,
  EMBEDDING_DIMENSIONS,
  type Embedding,
} from '@comperflow/shared-models';
import { LlmError, LlmTruncatedError, describeError, type CompletionRequest, type LlmProvider } from './llm-types';

export interface LmStudioOptions {
  readonly host?: string;
  readonly chatModel?: string;
  readonly embeddingModel?: string;
  readonly chatTimeoutMs?: number;
  readonly embeddingTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

interface ChatPayload {
  readonly choices?: readonly {
    readonly message?: { readonly content?: unknown; readonly reasoning_content?: unknown };
    readonly finish_reason?: unknown;
  }[];
  readonly error?: unknown;
}

interface EmbedPayload {
  readonly data?: readonly { readonly embedding?: unknown }[];
  readonly error?: unknown;
}

interface ModelsPayload {
  readonly data?: readonly { readonly id?: unknown }[];
}

/**
 * LM Studio's OpenAI-compatible API. Only three routes are used: model listing
 * for health, chat completions (optionally schema-constrained) and embeddings.
 */
export class LmStudioClient implements LlmProvider {
  readonly name = 'lmstudio';
  readonly chatModel: string;
  readonly embeddingModel: string;

  private readonly host: string;
  private readonly chatTimeoutMs: number;
  private readonly embeddingTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: LmStudioOptions = {}) {
    this.host = (options.host ?? DEFAULT_LM_STUDIO_HOST).replace(/\/+$/, '');
    this.chatModel = options.chatModel ?? DEFAULT_LM_STUDIO_CHAT_MODEL;
    this.embeddingModel = options.embeddingModel ?? DEFAULT_LM_STUDIO_EMBEDDING_MODEL;
    this.chatTimeoutMs = options.chatTimeoutMs ?? 300_000;
    this.embeddingTimeoutMs = options.embeddingTimeoutMs ?? 30_000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async health(): Promise<boolean> {
    try {
      const response = await this.fetchImpl(`${this.host}/models`, {
        signal: AbortSignal.timeout(5_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Model ids the server currently exposes; used to explain an unknown model. */
  async listModels(): Promise<string[]> {
    try {
      const response = await this.fetchImpl(`${this.host}/models`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) {
        return [];
      }
      const body = (await response.json()) as ModelsPayload;
      return (body.data ?? [])
        .map((entry) => entry.id)
        .filter((id): id is string => typeof id === 'string');
    } catch {
      return [];
    }
  }

  async embed(text: string): Promise<Embedding> {
    if (!text.trim()) {
      throw new LlmError('Cannot embed empty text');
    }

    const body = await this.post<EmbedPayload>(
      '/embeddings',
      { model: this.embeddingModel, input: text, encoding_format: 'float' },
      this.embeddingTimeoutMs,
    );

    const vector = body.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length === 0) {
      throw new LlmError('LM Studio returned no embeddings');
    }
    if (vector.length !== EMBEDDING_DIMENSIONS) {
      throw new LlmError(
        `${this.embeddingModel} produced a ${vector.length}-dimension embedding but the database ` +
          `schema requires ${EMBEDDING_DIMENSIONS}. Load a 768-dimension model (nomic-embed-text) ` +
          'or migrate the embedding column before switching.',
      );
    }
    if (!vector.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new LlmError('Embedding contained non-numeric values');
    }

    return vector as number[];
  }

  async complete(request: CompletionRequest): Promise<string> {
    const payload: Record<string, unknown> = {
      model: this.chatModel,
      stream: false,
      temperature: request.temperature ?? 0.1,
      max_tokens: request.maxTokens ?? 2048,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
    };

    if (request.schema) {
      payload['response_format'] = {
        type: 'json_schema',
        json_schema: {
          name: request.schemaName ?? 'response',
          strict: true,
          schema: request.schema,
        },
      };
    }

    const body = await this.post<ChatPayload>(
      '/chat/completions',
      payload,
      request.timeoutMs ?? this.chatTimeoutMs,
    );
    const choice = body.choices?.[0];
    const content = choice?.message?.content;

    if (typeof content !== 'string' || content.trim() === '') {
      // A reasoning model can burn the whole token budget before it writes the
      // answer. Say so plainly instead of returning an empty string upstream.
      const reasoning = choice?.message?.reasoning_content;
      const reasoned = typeof reasoning === 'string' && reasoning.trim() !== '';
      throw new LlmError(
        reasoned
          ? `${this.chatModel} returned only reasoning (finish: ${String(
              choice?.finish_reason ?? 'unknown',
            )}). Reasoning models need a much larger maxTokens budget; prefer a non-reasoning ` +
              'instruct model for extraction.'
          : 'LM Studio returned an empty chat response',
      );
    }

    if (choice?.finish_reason === 'length') {
      // The reply hit max_tokens mid-answer. Its JSON is incomplete, so say why rather than
      // letting the caller fail on a parse error.
      const maxTokens = request.maxTokens ?? 2048;
      throw new LlmTruncatedError(
        `${this.chatModel} stopped at its ${maxTokens}-token reply limit before it finished.`,
        maxTokens,
      );
    }
    return content;
  }

  private async post<T extends { error?: unknown }>(
    path: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.host}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new LlmError(
        `Could not reach LM Studio at ${this.host}: ${describeError(error)}. Start the local ` +
          'server (lms server start) and try again.',
      );
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      throw new LlmError(`LM Studio returned invalid JSON (${response.status})`, response.status);
    }

    if (!response.ok) {
      const detail =
        typeof parsed === 'object' && parsed !== null && 'error' in parsed
          ? stringifyError((parsed as { error: unknown }).error)
          : `${response.status} ${response.statusText}`;
      throw new LlmError(`LM Studio request failed: ${detail}`, response.status);
    }

    return parsed as T;
  }
}

function stringifyError(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof value === 'object' && 'message' in value) {
    return String((value as { message: unknown }).message);
  }
  return JSON.stringify(value);
}

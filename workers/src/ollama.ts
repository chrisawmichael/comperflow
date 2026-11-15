import {
  DEFAULT_CHAT_MODEL,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_OLLAMA_HOST,
  EMBEDDING_DIMENSIONS,
  type Embedding,
  type ExtractedCompetitionDraft,
  type RawCompetitionPost,
} from '@comp-pulse/shared-models';
import { buildExtractionPrompt, parseExtraction } from './extract';
import { LlmError, type CompletionRequest, type LlmProvider } from './llm-types';

export class OllamaError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'OllamaError';
  }
}

export interface OllamaClientOptions {
  readonly host?: string;
  readonly chatModel?: string;
  readonly embeddingModel?: string;
  readonly chatTimeoutMs?: number;
  readonly embeddingTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

interface ChatResponse {
  readonly message?: { readonly content?: unknown };
  readonly response?: unknown;
  readonly error?: unknown;
}

interface EmbedResponse {
  readonly embeddings?: unknown;
  readonly embedding?: unknown;
  readonly error?: unknown;
}

/**
 * Thin client for the local Ollama daemon. Extraction and embeddings are the
 * only two capabilities the pipeline needs, so there is no SDK in between.
 *
 * Ollama has no JSON-schema grammar, so schema-constrained calls fall back to
 * `format: "json"` and rely on the same tolerant parser as LM Studio.
 */
export class OllamaClient implements LlmProvider {
  readonly name = 'ollama';
  readonly chatModel: string;
  readonly embeddingModel: string;

  private readonly host: string;
  private readonly chatTimeoutMs: number;
  private readonly embeddingTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OllamaClientOptions = {}) {
    this.host = (options.host ?? DEFAULT_OLLAMA_HOST).replace(/\/+$/, '');
    this.chatModel = options.chatModel ?? DEFAULT_CHAT_MODEL;
    this.embeddingModel = options.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
    this.chatTimeoutMs = options.chatTimeoutMs ?? 180_000;
    this.embeddingTimeoutMs = options.embeddingTimeoutMs ?? 30_000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async health(): Promise<boolean> {
    try {
      const response = await this.fetchImpl(`${this.host}/api/tags`, {
        signal: AbortSignal.timeout(5_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async embed(text: string): Promise<Embedding> {
    if (!text.trim()) {
      throw new OllamaError('Cannot embed empty text');
    }

    const body = await this.post<EmbedResponse>(
      '/api/embed',
      { model: this.embeddingModel, input: text, truncate: true },
      this.embeddingTimeoutMs,
    );

    const embeddings = body.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length === 0 || !Array.isArray(embeddings[0])) {
      throw new OllamaError('Ollama returned no embeddings');
    }

    const vector = embeddings[0] as unknown[];
    if (vector.length !== EMBEDDING_DIMENSIONS) {
      throw new OllamaError(
        `Expected ${EMBEDDING_DIMENSIONS}-dimension embedding, received ${vector.length}. Is ${this.embeddingModel} installed?`,
      );
    }
    if (!vector.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new OllamaError('Embedding contained non-numeric values');
    }

    return vector as number[];
  }

  async extract(post: RawCompetitionPost): Promise<ExtractedCompetitionDraft> {
    const body = await this.post<ChatResponse>(
      '/api/chat',
      {
        model: this.chatModel,
        stream: false,
        format: 'json',
        options: { temperature: 0.1, num_ctx: 32768 },
        messages: [
          {
            role: 'system',
            content:
              'You are a precise data-extraction engine for a UK competition directory. You only return valid JSON.',
          },
          { role: 'user', content: buildExtractionPrompt(post) },
        ],
      },
      this.chatTimeoutMs,
    );

    const content = body.message?.content ?? body.response;
    if (typeof content !== 'string' || content.trim() === '') {
      throw new OllamaError('Ollama returned an empty chat response');
    }

    return parseExtraction(content, post);
  }

  async complete(request: CompletionRequest): Promise<string> {
    const payload: Record<string, unknown> = {
      model: this.chatModel,
      stream: false,
      options: { temperature: request.temperature ?? 0.1, num_ctx: 32768 },
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
    };
    if (request.schema) {
      payload['format'] = 'json';
    }

    const body = await this.post<ChatResponse>(
      '/api/chat',
      payload,
      request.timeoutMs ?? this.chatTimeoutMs,
    );

    const content = body.message?.content ?? body.response;
    if (typeof content !== 'string' || content.trim() === '') {
      throw new LlmError('Ollama returned an empty chat response');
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
      throw new OllamaError(
        `Could not reach Ollama at ${this.host}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      throw new OllamaError(`Ollama returned invalid JSON (${response.status})`, response.status);
    }

    if (!response.ok) {
      const message =
        typeof parsed === 'object' && parsed !== null && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : `${response.status} ${response.statusText}`;
      throw new OllamaError(`Ollama request failed: ${message}`, response.status);
    }

    return parsed as T;
  }
}

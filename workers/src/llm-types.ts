/**
 * The contract every local inference backend implements. The ingestion pipeline
 * and the capture/entry services only ever see this interface, so swapping
 * LM Studio for Ollama (or anything else OpenAI-shaped) is a factory change.
 */
export type JsonSchema = Readonly<Record<string, unknown>>;

export interface CompletionRequest {
  readonly system: string;
  readonly user: string;
  /** When present, the backend is asked to constrain output to this schema. */
  readonly schema?: JsonSchema;
  readonly schemaName?: string;
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly timeoutMs?: number;
}

export interface LlmProvider {
  readonly name: string;
  readonly chatModel: string;
  readonly embeddingModel: string;
  health(): Promise<boolean>;
  /** Returns the assistant message content (never the reasoning trace). */
  complete(request: CompletionRequest): Promise<string>;
  embed(text: string): Promise<readonly number[]>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

/** The model stopped because it reached the reply's token limit, so its answer is incomplete. */
export class LlmTruncatedError extends LlmError {
  constructor(
    message: string,
    readonly maxTokens: number,
  ) {
    super(message);
    this.name = 'LlmTruncatedError';
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

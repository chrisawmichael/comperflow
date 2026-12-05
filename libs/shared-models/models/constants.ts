/** Width of the `nomic-embed-text` embedding space. */
export const EMBEDDING_DIMENSIONS = 768;

/**
 * How a competition is entered. Slugs match `competition_types.slug` in the
 * database (seed.sql plus migration 20250101000300). Keep the two in step; the
 * capture model is constrained to this list and the database ignores unknown slugs.
 */
export const COMPETITION_TYPE_SLUGS = [
  'simple-form',
  'gleam',
  'rafflecopter',
  'facebook',
  'instagram',
  'twitter',
  'tiktok',
  'youtube',
  'email',
  'text-to-win',
  'instant-win',
  'creative',
  'postal',
  'app',
  'other',
] as const;
export type CompetitionTypeSlug = (typeof COMPETITION_TYPE_SLUGS)[number];
/** Longest terms text read by the model, in characters. */
export const MAX_TERMS_TEXT_CHARS = 100_000;
/** Most entry questions kept per competition. The database applies the same literal 10. */
export const MAX_ENTRY_QUESTIONS = 10;
/** Longest question or answer text kept. The database applies the same 2000. */
export const MAX_ENTRY_TEXT_CHARS = 2000;
/** Cosine similarity at or above this value is treated as the same competition. */
export const SEMANTIC_DUPLICATE_THRESHOLD = 0.85;


export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434';
export const DEFAULT_CHAT_MODEL = 'qwen2.5:72b-64k';
export const DEFAULT_EMBEDDING_MODEL = 'nomic-embed-text';

/**
 * Local inference defaults. LM Studio is the default provider because it serves
 * an OpenAI-compatible API; Ollama remains selectable with `LLM_PROVIDER=ollama`.
 */
export type LlmProviderName = 'lmstudio' | 'ollama';

export const DEFAULT_LLM_PROVIDER: LlmProviderName = 'lmstudio';
export const DEFAULT_LM_STUDIO_HOST = 'http://127.0.0.1:1234/v1';

/** Non-reasoning instruct model: ~15s per schema-constrained extraction, no hidden reasoning. */
export const DEFAULT_LM_STUDIO_CHAT_MODEL = 'gemma-3-27b-it-qat';

/** Stronger model for the agent role (capture answer lookup), where judgement matters more than JSON speed. */
export const DEFAULT_LM_STUDIO_AGENT_MODEL = 'qwen3.5-122b-a10b';

/** Disciplined JSON for forum threads, where one response carries many listings. */
export const DEFAULT_LM_STUDIO_THREAD_MODEL = 'qwen2.5-coder-32b-instruct';

/**
 * Escalation only. Reasoning models spend the token budget before they answer, so
 * this must never sit on the capture or entry button path.
 */
export const DEFAULT_LM_STUDIO_REASONING_MODEL = 'deepseek-r1-distill-llama-70b';

/** 768-dimension space, matching the `vector(768)` column. */
export const DEFAULT_LM_STUDIO_EMBEDDING_MODEL = 'text-embedding-nomic-embed-text-v1.5';

export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 500;

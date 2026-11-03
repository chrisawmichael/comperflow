/** Width of the `nomic-embed-text` embedding space. */
export const EMBEDDING_DIMENSIONS = 768;

/** Cosine similarity at or above this value is treated as the same competition. */
export const SEMANTIC_DUPLICATE_THRESHOLD = 0.85;

/** Deterministic local user used until authenticated accounts land. */
export const DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';
export const DEMO_USER_EMAIL = 'demo@comp-pulse.local';

export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434';
export const DEFAULT_CHAT_MODEL = 'qwen2.5:72b-64k';
export const DEFAULT_EMBEDDING_MODEL = 'nomic-embed-text';

export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 500;

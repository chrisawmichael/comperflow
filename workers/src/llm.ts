import {
  DEFAULT_LLM_PROVIDER,
  DEFAULT_LM_STUDIO_ANALYSIS_MODEL,
  DEFAULT_LM_STUDIO_CHAT_MODEL,
  DEFAULT_LM_STUDIO_EMBEDDING_MODEL,
  DEFAULT_LM_STUDIO_HOST,
  DEFAULT_LM_STUDIO_REASONING_MODEL,
  DEFAULT_LM_STUDIO_THREAD_MODEL,
  DEFAULT_OLLAMA_HOST,
  type LlmProviderName,
} from '@comperflow/shared-models';
import { LmStudioClient } from './lmstudio';
import { OllamaClient } from './ollama';
import type { LlmProvider } from './llm-types';

export * from './llm-types';

/**
 * `chat` classifies and extracts a single page and reads terms; `analysis` is the stronger model
 * that looks up quiz answers (and does page analysis when CAPTURE_MODEL names it);
 * `thread` parses many listings from one forum page; `reasoning` is an opt-in
 * escalation for genuinely hard pages.
 */
export type LlmRole = 'chat' | 'analysis' | 'thread' | 'reasoning';

export interface LlmFactoryOptions {
  /** Overrides the provider selected by `LLM_PROVIDER`. */
  readonly provider?: LlmProviderName;
  readonly role?: LlmRole;
  readonly chatModel?: string;
  readonly embeddingModel?: string;
  readonly host?: string;
  readonly maxTokens?: number;
}

type Env = Readonly<Record<string, string | undefined>>;

function resolveProvider(env: Env, override?: LlmProviderName): LlmProviderName {
  const raw = (override ?? env['LLM_PROVIDER'] ?? DEFAULT_LLM_PROVIDER).toLowerCase();
  return raw === 'ollama' ? 'ollama' : 'lmstudio';
}

function lmStudioModelFor(role: LlmRole, env: Env): string {
  const chat = env['LM_STUDIO_CHAT_MODEL'] ?? DEFAULT_LM_STUDIO_CHAT_MODEL;
  switch (role) {
    case 'analysis':
      // LM_STUDIO_AGENT_MODEL is the name from before the Enter agent was removed; still read.
      return env['LM_STUDIO_ANALYSIS_MODEL'] ?? env['LM_STUDIO_AGENT_MODEL'] ?? DEFAULT_LM_STUDIO_ANALYSIS_MODEL;
    case 'thread':
      return env['LM_STUDIO_THREAD_MODEL'] ?? DEFAULT_LM_STUDIO_THREAD_MODEL;
    case 'reasoning':
      return env['LM_STUDIO_REASONING_MODEL'] ?? DEFAULT_LM_STUDIO_REASONING_MODEL;
    default:
      return chat;
  }
}

/**
 * Builds the provider the pipeline should use.
 *
 * Extraction/classification defaults to a fast non-reasoning instruct model, the
 * answer lookup gets the larger model where judgement beats latency, and forum
 * threads get the model with the tightest JSON discipline. Every role reads its
 * model id from the environment, so no code change is needed to swap them.
 */
export function createLlmProvider(env: Env = process.env, options: LlmFactoryOptions = {}): LlmProvider {
  const provider = resolveProvider(env, options.provider);
  const role = options.role ?? 'chat';

  if (provider === 'ollama') {
    return new OllamaClient({
      host: options.host ?? env['OLLAMA_HOST'] ?? DEFAULT_OLLAMA_HOST,
      chatModel:
        options.chatModel ??
        (role === 'analysis' ? (env['OLLAMA_ANALYSIS_MODEL'] ?? env['OLLAMA_AGENT_MODEL']) : env['OLLAMA_CHAT_MODEL']) ??
        env['OLLAMA_CHAT_MODEL'],
      embeddingModel: options.embeddingModel ?? env['OLLAMA_EMBEDDING_MODEL'],
    });
  }

  return new LmStudioClient({
    host: options.host ?? env['LM_STUDIO_HOST'] ?? DEFAULT_LM_STUDIO_HOST,
    chatModel: options.chatModel ?? lmStudioModelFor(role, env),
    embeddingModel:
      options.embeddingModel ?? env['LM_STUDIO_EMBEDDING_MODEL'] ?? DEFAULT_LM_STUDIO_EMBEDDING_MODEL,
  });
}

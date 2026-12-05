import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LM_STUDIO_ANALYSIS_MODEL, DEFAULT_LM_STUDIO_CHAT_MODEL } from '@comperflow/shared-models';
import { createLlmProvider } from '../src/llm';

describe('model roles', () => {
  it('gives the analysis role LM_STUDIO_ANALYSIS_MODEL', () => {
    const llm = createLlmProvider({ LM_STUDIO_ANALYSIS_MODEL: 'new-name', LM_STUDIO_AGENT_MODEL: 'old-name' }, { role: 'analysis' });
    assert.equal(llm.chatModel, 'new-name');
  });

  it('still reads the old LM_STUDIO_AGENT_MODEL name, then the default', () => {
    assert.equal(createLlmProvider({ LM_STUDIO_AGENT_MODEL: 'old-name' }, { role: 'analysis' }).chatModel, 'old-name');
    assert.equal(createLlmProvider({}, { role: 'analysis' }).chatModel, DEFAULT_LM_STUDIO_ANALYSIS_MODEL);
  });

  it('keeps the chat role on the chat model', () => {
    assert.equal(createLlmProvider({}, {}).chatModel, DEFAULT_LM_STUDIO_CHAT_MODEL);
  });

  it('reads OLLAMA_ANALYSIS_MODEL, then OLLAMA_AGENT_MODEL, then OLLAMA_CHAT_MODEL for Ollama', () => {
    const env = { LLM_PROVIDER: 'ollama', OLLAMA_CHAT_MODEL: 'chat' };
    assert.equal(createLlmProvider({ ...env, OLLAMA_ANALYSIS_MODEL: 'new' }, { role: 'analysis' }).chatModel, 'new');
    assert.equal(createLlmProvider({ ...env, OLLAMA_AGENT_MODEL: 'old' }, { role: 'analysis' }).chatModel, 'old');
    assert.equal(createLlmProvider(env, { role: 'analysis' }).chatModel, 'chat');
  });
});

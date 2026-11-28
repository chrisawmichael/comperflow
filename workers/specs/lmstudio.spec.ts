import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LmStudioClient } from '../src/lmstudio';
import { LlmTruncatedError } from '../src/llm-types';

function clientReturning(choice: Record<string, unknown>): LmStudioClient {
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ choices: [choice] }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
  return new LmStudioClient({ host: 'http://lmstudio.test/v1', chatModel: 'test-model', fetchImpl });
}

describe('LmStudioClient.complete', () => {
  it('returns the content of a finished reply', async () => {
    const client = clientReturning({ message: { content: '{"ok":true}' }, finish_reason: 'stop' });
    assert.equal(await client.complete({ system: 's', user: 'u', maxTokens: 100 }), '{"ok":true}');
  });
  it('reports a reply cut off at the token limit instead of returning broken JSON', async () => {
    const client = clientReturning({ message: { content: '{"competitions":[{"title":"Win' }, finish_reason: 'length' });
    await assert.rejects(client.complete({ system: 's', user: 'u', maxTokens: 4000 }), (error: unknown) => {
      assert.ok(error instanceof LlmTruncatedError);
      assert.equal(error.maxTokens, 4000);
      assert.match(error.message, /4000-token reply limit/);
      return true;
    });
  });
});

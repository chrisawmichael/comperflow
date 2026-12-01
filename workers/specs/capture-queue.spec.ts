import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LLM_CONCURRENCY, createCaptureQueue, resolveLlmConcurrency } from '../src/capture-queue';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('resolveLlmConcurrency', () => {
  it('runs one capture at a time when LLM_CONCURRENCY says nothing', () => {
    assert.equal(DEFAULT_LLM_CONCURRENCY, 1);
    assert.equal(resolveLlmConcurrency(undefined), 1);
  });

  it('reads a positive integer and ignores anything unusable', () => {
    assert.equal(resolveLlmConcurrency('4'), 4);
    for (const raw of ['', '   ', '0', '-2', 'abc', 'two']) {
      assert.equal(resolveLlmConcurrency(raw), 1, `"${raw}"`);
    }
  });

  it('clamps a very large value instead of flooding the model', () => {
    assert.equal(resolveLlmConcurrency('1000'), 32);
  });
});

describe('createCaptureQueue', () => {
  it('keeps arrival order and resolves each task with its own value', async () => {
    const queue = createCaptureQueue({ concurrency: 1 });
    const order: string[] = [];
    const run = (name: string) =>
      queue.run(async () => {
        order.push(`start ${name}`);
        await sleep(5);
        order.push(`end ${name}`);
        return name;
      });

    assert.deepEqual(await Promise.all([run('a'), run('b'), run('c')]), ['a', 'b', 'c']);
    assert.deepEqual(order, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('runs up to the concurrency it is given', async () => {
    const queue = createCaptureQueue({ concurrency: 2 });
    let running = 0;
    let peak = 0;
    await Promise.all(
      [1, 2, 3, 4].map(() =>
        queue.run(async () => {
          running += 1;
          peak = Math.max(peak, running);
          await sleep(10);
          running -= 1;
        }),
      ),
    );
    assert.equal(peak, 2);
  });

  it('rejects a failed task without blocking the ones behind it', async () => {
    const queue = createCaptureQueue({ concurrency: 1 });
    const failed = queue.run(async () => {
      throw new Error('boom');
    });
    const after = queue.run(async () => 'ok');
    await assert.rejects(failed, /boom/);
    assert.equal(await after, 'ok');
  });

  it('logs enqueue, start and finish with the queue depth', async () => {
    const logs: string[] = [];
    const queue = createCaptureQueue({ concurrency: 1, log: (message) => logs.push(message) });
    await Promise.all([queue.run(async () => undefined), queue.run(async () => undefined)]);
    assert.deepEqual(logs, [
      '[Queue] Enqueued (active: 0, waiting: 1)',
      '[Queue] Enqueued (active: 0, waiting: 2)',
      '[Queue] Started (active: 1, waiting: 1)',
      '[Queue] Finished (active: 0, waiting: 1)',
      '[Queue] Started (active: 1, waiting: 0)',
      '[Queue] Finished (active: 0, waiting: 0)',
    ]);
  });
});

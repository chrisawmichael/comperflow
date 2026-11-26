import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRateLimiter } from '../src/rate-limit';
describe('rate limiter', () => {
  it('allows up to the limit then blocks with a retry-after', () => {
    let time = 1_000;
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => time });
    assert.deepEqual(limiter.take('a'), { allowed: true });
    assert.deepEqual(limiter.take('a'), { allowed: true });
    time += 10_000;
    assert.deepEqual(limiter.take('a'), { allowed: false, retryAfterSeconds: 50 });
  });
  it('resets after the window', () => {
    let time = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1_000, now: () => time });
    assert.equal(limiter.take('a').allowed, true);
    assert.equal(limiter.take('a').allowed, false);
    time = 1_000;
    assert.equal(limiter.take('a').allowed, true);
  });
  it('tracks keys independently', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1_000, now: () => 0 });
    assert.equal(limiter.take('a').allowed, true);
    assert.equal(limiter.take('b').allowed, true);
    assert.equal(limiter.take('a').allowed, false);
  });
});

/**
 * In-memory fixed-window rate limiter. State lives in this process only, which
 * is enough for a single API instance. Expired keys are pruned on each call.
 */
export interface RateLimiterOptions {
  readonly limit: number;
  readonly windowMs: number;
  /** Clock in milliseconds; injectable for tests. */
  readonly now?: () => number;
}
export type RateLimitResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterSeconds: number };
export interface RateLimiter {
  take(key: string): RateLimitResult;
}
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const now = options.now ?? Date.now;
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return {
    take(key: string): RateLimitResult {
      const current = now();
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= current) {
          buckets.delete(bucketKey);
        }
      }
      const bucket = buckets.get(key);
      if (!bucket) {
        buckets.set(key, { count: 1, resetAt: current + options.windowMs });
        return { allowed: true };
      }
      if (bucket.count >= options.limit) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - current) / 1000)) };
      }
      bucket.count += 1;
      return { allowed: true };
    },
  };
}

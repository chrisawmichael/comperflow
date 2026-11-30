import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { ApiHttpError } from './http-kit';

export const SERVICE_KEY_HEADER = 'x-service-key';

/**
 * Checks the shared service key on an internal route. Fails closed: an unset
 * key answers 503, a missing or wrong key answers 401.
 */
export function checkServiceKey(req: IncomingMessage, configuredKey: string | undefined): void {
  if (!configuredKey) {
    throw new ApiHttpError(503, 'service_key_unconfigured', 'The ingest service key is not configured on this server');
  }
  const header = req.headers[SERVICE_KEY_HEADER];
  const supplied = typeof header === 'string' ? header : '';
  const expected = Buffer.from(configuredKey, 'utf8');
  const actual = Buffer.from(supplied, 'utf8');
  if (supplied === '' || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new ApiHttpError(401, 'unauthorized', 'A valid service key is required');
  }
}

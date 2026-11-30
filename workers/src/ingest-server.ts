import { createJwtVerifier, parseAdminEmails } from './auth';
import { INGEST_FUNCTIONS, createFunctionCaller, createPool } from './db';
import { createIngestApiServer } from './ingest-api';

function resolvePort(): number {
  const parsed = Number.parseInt(process.env['INGEST_API_PORT'] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3200;
}

const port = resolvePort();
const host = process.env['HOST'] || '127.0.0.1';
const pool = createPool();
const caller = createFunctionCaller(pool, INGEST_FUNCTIONS);

const supabaseUrl = process.env['SUPABASE_URL'] || 'http://127.0.0.1:54321';
const adminEmails = parseAdminEmails(process.env['ADMIN_EMAILS']);
const serviceKey = process.env['INGEST_SERVICE_KEY'] || undefined;
console.log(`Auth: ${adminEmails.length} admin email(s) configured`);
if (adminEmails.length === 0) {
  console.warn('Warning: ADMIN_EMAILS is empty, so nobody can use the review routes.');
}
if (!serviceKey) {
  console.warn('Warning: INGEST_SERVICE_KEY is not set, so /api/ingest/* answers 503 and nothing can be captured.');
}

const server = createIngestApiServer({
  call: caller.call,
  log: (message) => console.log(message),
  auth: { verifier: createJwtVerifier({ supabaseUrl }), adminEmails },
  serviceKey,
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`Comp-Pulse ingest-api listening on http://${host}:${actualPort}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down.`);
  server.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

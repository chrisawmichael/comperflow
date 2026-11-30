import { createJwtVerifier, parseAdminEmails } from './auth';
import { INGEST_FUNCTIONS, createFunctionCaller, createPool } from './db';
import { resolvePort, runService } from './http-kit';
import { createIngestApiServer } from './ingest-api';

const port = resolvePort('INGEST_API_PORT', 3200);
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

runService(server, { name: 'ingest-api', port, host, onShutdown: () => pool.end() });

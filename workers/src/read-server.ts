import { createJwtVerifier, parseAdminEmails } from './auth';
import { READ_FUNCTIONS, createFunctionCaller, createPool } from './db';
import { createReadApiServer } from './read-api';

function resolvePort(): number {
  const parsed = Number.parseInt(process.env['READ_API_PORT'] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3300;
}

const port = resolvePort();
const host = process.env['HOST'] || '127.0.0.1';
const pool = createPool();
const caller = createFunctionCaller(pool, READ_FUNCTIONS);

const supabaseUrl = process.env['SUPABASE_URL'] || 'http://127.0.0.1:54321';
const supabaseAnonKey = process.env['SUPABASE_ANON_KEY'];
const adminEmails = parseAdminEmails(process.env['ADMIN_EMAILS']);
console.log(`Auth: ${adminEmails.length} admin email(s) configured`);
if (adminEmails.length === 0) {
  console.warn('Warning: ADMIN_EMAILS is empty, so nobody can use the review and stats routes.');
}
if (!supabaseAnonKey) {
  console.warn('Warning: SUPABASE_ANON_KEY is not set, so GET /api/config answers 503 and sign-in cannot start.');
}

const server = createReadApiServer({
  call: caller.call,
  log: (message) => console.log(message),
  auth: { verifier: createJwtVerifier({ supabaseUrl }), adminEmails },
  publicConfig: supabaseAnonKey ? { supabaseUrl, supabaseAnonKey } : undefined,
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`Comp-Pulse read-api listening on http://${host}:${actualPort}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down.`);
  server.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

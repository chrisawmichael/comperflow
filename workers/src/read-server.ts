import { createJwtVerifier, parseAdminEmails } from './auth';
import { READ_FUNCTIONS, createFunctionCaller, createPool } from './db';
import { resolvePort, runService } from './http-kit';
import { createReadApiServer } from './read-api';

const port = resolvePort('READ_API_PORT', 3300);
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

runService(server, { name: 'read-api', port, host, onShutdown: () => pool.end() });

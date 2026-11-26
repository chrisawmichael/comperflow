import { createApiServer } from './api';
import { createJwtVerifier, parseAdminEmails } from './auth';
import { createFunctionCaller, createPool } from './db';
import { entryProfileFromEnv, resolveEntryBrowserPath } from './entry';
import { createLlmProvider } from './llm';

function resolvePort(): number {
  for (const key of ['COMP_PULSE_API_PORT', 'PORT']) {
    const parsed = Number.parseInt(process.env[key] ?? '', 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 3000;
}

const port = resolvePort();
const host = process.env['HOST'] || '127.0.0.1';

const pool = createPool();
const caller = createFunctionCaller(pool);

const llm = createLlmProvider();
const agentLlm = createLlmProvider(process.env, { role: 'agent' });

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
const server = createApiServer({
  call: caller.call,
  log: (message) => console.log(message),
  auth: { verifier: createJwtVerifier({ supabaseUrl }), adminEmails },
  publicConfig: supabaseAnonKey ? { supabaseUrl, supabaseAnonKey } : undefined,
  llm,
  agentLlm,
  entry: {
    browserPath: resolveEntryBrowserPath(),
    headless: process.env['ENTRY_HEADLESS'] === 'true',
    userDataDir: process.env['ENTRY_CHROME_PROFILE'],
    profileDirectory: process.env['ENTRY_CHROME_PROFILE_DIRECTORY'],
    // Submitting stays opt-in; the agent fills the form and stops.
    allowSubmit: false,
    profile: entryProfileFromEnv(),
  },
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`Comp-Pulse API listening on http://${host}:${actualPort}`);
  console.log(`Models — capture: ${llm.chatModel} | entry: ${agentLlm.chatModel} (${llm.name})`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down.`);
  server.close();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

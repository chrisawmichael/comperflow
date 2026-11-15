import { createApiServer } from './api';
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

const server = createApiServer({
  call: caller.call,
  log: (message) => console.log(message),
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

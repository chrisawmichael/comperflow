import { createApiServer } from './api';
import { createFunctionCaller, createPool } from './db';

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
const server = createApiServer({
  call: caller.call,
  log: (message) => console.log(message),
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`Comp-Pulse API listening on http://${host}:${actualPort}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down.`);
  server.close();
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

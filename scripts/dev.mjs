#!/usr/bin/env node
/**
 * Runs the read, ingest and capture APIs, the public app and the backoffice together.
 *
 *   npm run dev
 *
 * Each process is prefixed in the output ([read], [ingest], [capture], [web], [admin]). Ctrl+C stops
 * all of them, and if any one dies on its own the others are taken down with it
 * so no orphan keeps a port.
 *
 * Before starting, it checks the things it does NOT start and prints a warning
 * for each one that is missing. It never blocks: you can still run without the
 * models, for example, and just not use capture.
 *   - Supabase Postgres on :54322            fix: npm run db:up
 *   - LM Studio server on :1234              fix: npm run llm:up
 *   - the capture and embedding models       fix: npm run llm:up
 * The schema is applied with `npm run db:reset`; this script does not check it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const TASKS = [
  { name: 'read', script: 'api:read' },
  { name: 'ingest', script: 'api:ingest' },
  { name: 'capture', script: 'api:capture' },
  { name: 'web', script: 'start' },
  { name: 'admin', script: 'start:backoffice' },
];
// ingest-api only accepts /api/ingest/* calls that carry this key. Generate one for this run
// when the environment has none, so `npm run dev` works with no setup.
if (!process.env.INGEST_SERVICE_KEY) {
  process.env.INGEST_SERVICE_KEY = randomBytes(32).toString('hex');
  console.log('[dev] INGEST_SERVICE_KEY not set; generated a random one for this run');
}
// The services read .env themselves; the preflight reads it too so it checks the same models.
const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));
const fileEnv = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
const setting = (name) => process.env[name] || fileEnv[name];
const CHAT = setting('LM_STUDIO_CHAT_MODEL') || 'gemma-3-27b-it-qat';
const EMBEDDING = setting('LM_STUDIO_EMBEDDING_MODEL') || 'text-embedding-nomic-embed-text-v1.5';
const CAPTURE = setting('CAPTURE_MODEL')?.trim() || CHAT;

/** Resolves true when something accepts a TCP connection on the port. */
function portOpen(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(1_500);
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('timeout', () => (socket.destroy(), resolve(false)));
    socket.once('error', () => resolve(false));
  });
}

/** Prints a warning for each missing dependency. Returns nothing; never exits. */
async function preflight() {
  const warnings = [];
  if (!(await portOpen(54322))) {
    warnings.push('Supabase Postgres is not reachable on :54322. Run: npm run db:up');
  }
  if (!(await portOpen(1234))) {
    warnings.push('LM Studio server is not reachable on :1234. Capture and entry (capture-api) will fail. Run: npm run llm:up');
  } else {
    const ps = spawnSync('lms', ['ps', '--json'], { encoding: 'utf8' });
    if (!ps.error && ps.status === 0) {
      try {
        const loaded = new Set(JSON.parse(ps.stdout).map((model) => model.identifier));
        for (const model of new Set([CHAT, CAPTURE, EMBEDDING])) {
          if (!loaded.has(model)) {
            warnings.push(`Model "${model}" is not loaded. It will load on first use with the small default context. Run: npm run llm:up`);
          }
        }
      } catch {
        // `lms ps` gave unexpected output; the port check above is enough.
      }
    }
  }
  for (const warning of warnings) console.warn(`[dev] warning: ${warning}`);
  if (warnings.length === 0) console.log('[dev] preflight ok: Supabase and LM Studio are ready');
}

const children = [];
let shuttingDown = false;
let remaining = TASKS.length;

function prefix(name, stream, sink) {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) sink.write(`[${name}] ${line}\n`);
  });
  stream.on('end', () => {
    if (buffer) sink.write(`[${name}] ${buffer}\n`);
  });
}

function terminate(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    return;
  }
  try {
    // Each child leads its own process group: npm → node / ng → esbuild.
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Already gone.
    }
  }
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const { child } of children) terminate(child);
  // Never hang on a grandchild that ignores SIGTERM.
  setTimeout(() => process.exit(code), 5_000).unref();
  process.exitCode = code;
}

await preflight();
for (const task of TASKS) {
  const child = spawn(NPM, ['run', task.script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    env: process.env,
  });

  prefix(task.name, child.stdout, process.stdout);
  prefix(task.name, child.stderr, process.stderr);

  child.on('error', (error) => {
    console.error(`[dev] could not start '${task.script}': ${error.message}`);
    shutdown(1);
  });

  child.on('exit', (code, signal) => {
    remaining -= 1;
    if (!shuttingDown) {
      const reason = signal ? `signal ${signal}` : `exit code ${code}`;
      console.log(`[dev] ${task.name} stopped (${reason}); stopping the others`);
      shutdown(code ?? 1);
    }
    if (remaining === 0) process.exit(process.exitCode ?? 0);
  });

  children.push({ name: task.name, child });
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => shutdown(0));
}

console.log('[dev] starting read-api, ingest-api, capture-api, web and admin (Ctrl+C stops all)');

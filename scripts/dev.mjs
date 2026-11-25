#!/usr/bin/env node
/**
 * Runs the API and the public dev server together.
 *
 *   npm run dev
 *
 * Each process is prefixed in the output. Ctrl+C stops both, and if either one
 * dies on its own the other is taken down with it so no orphan keeps a port.
 *
 * Assumes `npm run db:up` (Supabase) is running and `npm run db:reset` has applied the schema.
 */
import { spawn } from 'node:child_process';

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const TASKS = [
  { name: 'api', script: 'api' },
  { name: 'web', script: 'start' },
];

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
      console.log(`[dev] ${task.name} stopped (${reason}); stopping the other process`);
      shutdown(code ?? 1);
    }
    if (remaining === 0) process.exit(process.exitCode ?? 0);
  });

  children.push({ name: task.name, child });
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => shutdown(0));
}

console.log('[dev] starting api and web (Ctrl+C stops both)');

#!/usr/bin/env node
/**
 * Starts everything without clearing anything.
 *
 *   npm run start:all
 *
 * Steps, in order:
 *   1. Stops whatever listens on the API and app ports (3000, 3100, 3200, 3300, 4200, 4300).
 *   2. Starts Supabase if it is not running (needs Docker running).
 *   3. Applies any new migrations to the dev database (`supabase migration up`). Existing data,
 *      the capture spool and the test database are left alone.
 *   4. Loads the LM Studio models. A failure only warns.
 *   5. Runs `npm run dev` (read, ingest and capture APIs, public app, backoffice) in this terminal.
 *
 * Unlike `npm run restart`, it does not reset the database, empty the spool or rebuild the extension.
 */
import { spawn, spawnSync } from 'node:child_process';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const PORTS = [3000, 3100, 3200, 3300, 4200, 4300];
function log(message) {
  console.log(`[start] ${message}`);
}
function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: process.env });
  return !result.error && result.status === 0;
}
function must(label, command, args) {
  log(label);
  if (!run(command, args)) {
    console.error(`[start] failed: ${label}`);
    process.exit(1);
  }
}
function listeners(port) {
  const found = spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  return (found.stdout ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
}
function freePort(port) {
  const pids = listeners(port);
  for (const pid of pids) {
    try {
      process.kill(Number(pid), 'SIGTERM');
      log(`stopped process ${pid} on :${port}`);
    } catch {
      // Already gone.
    }
  }
  return pids.length > 0;
}
async function waitForPortsFree(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (PORTS.every((port) => listeners(port).length === 0)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  log('warning: a port is still in use; npm run dev may fail to bind it');
}
log('stopping any earlier APIs and apps');
if (PORTS.map(freePort).some(Boolean)) {
  await waitForPortsFree(10_000);
}
const status = spawnSync('supabase', ['status'], { stdio: 'ignore' });
if (status.error || status.status !== 0) {
  must('starting Supabase', NPM, ['run', 'db:up']);
}
must('applying new migrations (data is kept)', 'supabase', ['migration', 'up']);
log('loading the LM Studio models');
if (!run(NPM, ['run', 'llm:up'])) {
  log('warning: LM Studio models did not load; capture will fail until they do (npm run llm:up)');
}
log('starting the APIs, public app and backoffice');
const dev = spawn(NPM, ['run', 'dev'], { stdio: 'inherit', env: process.env });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {});
}
dev.on('exit', (code) => process.exit(code ?? 0));

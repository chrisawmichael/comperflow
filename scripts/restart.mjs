#!/usr/bin/env node
/**
 * Resets the local database and restarts everything, for example after pulling new migrations.
 *
 *   npm run restart
 *
 * Steps, in order:
 *   1. Stops whatever listens on the API and app ports (3000, 3100, 3200, 3300, 4200, 4300), such as an
 *      earlier `npm run dev` in another terminal.
 *   2. Starts Supabase if it is not running (needs Docker).
 *   3. Resets the dev database: migrations + seed. This DELETES all dev data.
 *      Also empties the capture spool (pending, processing, done and failed under SPOOL_DIR,
 *      default .data/spool), so no capture outlives the report rows the reset deletes.
 *   4. Re-applies the test database used by `npm run test:db`.
 *   5. Loads the LM Studio models (already-loaded models are left alone). A failure here
 *      only warns, because the apps still run without the models.
 *   6. Rebuilds the Chrome extension. Chrome still needs its reload button pressed.
 *   7. Runs `npm run dev` (read, ingest and capture APIs, public app, backoffice) in this terminal.
 *
 * A failure in steps 2 to 4 or 6 stops the script before anything is started.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const PORTS = [3000, 3100, 3200, 3300, 4200, 4300];
const SPOOL_DIR = process.env['SPOOL_DIR'] || fileURLToPath(new URL('../.data/spool', import.meta.url));
const SPOOL_SUBDIRS = ['pending', 'processing', 'done', 'failed'];
function log(message) {
  console.log(`[restart] ${message}`);
}
/** Runs a command with inherited output. Returns true on exit code 0. */
function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: process.env });
  return !result.error && result.status === 0;
}
function must(label, command, args) {
  log(label);
  if (!run(command, args)) {
    console.error(`[restart] failed: ${label}`);
    process.exit(1);
  }
}
/** Sends SIGTERM to every process listening on the port. Uses lsof (macOS and Linux). */
function freePort(port) {
  const found = spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  const pids = (found.stdout ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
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
/** Deletes every file in the spool's four directories; the directories themselves are kept. */
function clearSpool() {
  let removed = 0;
  for (const sub of SPOOL_SUBDIRS) {
    const dir = join(SPOOL_DIR, sub);
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      continue; // Not created yet: capture-api makes it on start.
    }
    for (const name of names) {
      rmSync(join(dir, name), { recursive: true, force: true });
      removed += 1;
    }
  }
  log(`cleared the capture spool (${removed} file${removed === 1 ? '' : 's'}) in ${SPOOL_DIR}`);
}
async function waitForPortsFree(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const busy = PORTS.filter((port) => {
      const found = spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
      return (found.stdout ?? '').trim() !== '';
    });
    if (busy.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  log('warning: a port is still in use; npm run dev may fail to bind it');
}
log('stopping the API and apps');
if (PORTS.map(freePort).some(Boolean)) {
  await waitForPortsFree(10_000);
}
const status = spawnSync('supabase', ['status'], { stdio: 'ignore' });
if (status.error || status.status !== 0) {
  must('starting Supabase', NPM, ['run', 'db:up']);
}
must('resetting the dev database (migrations + seed)', NPM, ['run', 'db:reset']);
clearSpool();
must('applying the test database', NPM, ['run', 'db:apply']);
log('loading the LM Studio models');
if (!run(NPM, ['run', 'llm:up'])) {
  log('warning: LM Studio models did not load; capture and entry will fail until they do (npm run llm:up)');
}
must('building the Chrome extension', NPM, ['run', 'build:extension']);
log('extension rebuilt: press its reload button in chrome://extensions');
log('starting the APIs, public app and backoffice');
const dev = spawn(NPM, ['run', 'dev'], { stdio: 'inherit', env: process.env });
for (const signal of ['SIGINT', 'SIGTERM']) {
  // npm run dev shares this terminal and gets Ctrl+C itself; just wait for it to exit.
  process.on(signal, () => {});
}
dev.on('exit', (code) => process.exit(code ?? 0));

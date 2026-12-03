#!/usr/bin/env node
/**
 * Starts the LM Studio server and loads the models ComperFlow needs.
 *
 *   npm run llm:up              capture model + embedding model
 *   npm run llm:up -- --entry   also load the entry-agent model (large)
 *   npm run llm:up -- --down    unload every model
 *
 * Why this exists: LM Studio can load a model on the first request, but that
 * path uses the default 8,192-token context, makes the first capture wait on a
 * ~15 GB load, and (with "unload previous JIT model" on) can evict the chat model
 * every time the embedding model is called. Loading explicitly avoids all three.
 *
 * Model names and the context size come from the same environment variables the
 * API reads (LM_STUDIO_CHAT_MODEL, LM_STUDIO_AGENT_MODEL,
 * LM_STUDIO_EMBEDDING_MODEL), so the two never disagree. Models that are already
 * loaded are left alone. Requires the `lms` CLI that ships with LM Studio.
 */
import { spawnSync } from 'node:child_process';

const CHAT = process.env.LM_STUDIO_CHAT_MODEL || 'gemma-3-27b-it-qat';
const AGENT = process.env.LM_STUDIO_AGENT_MODEL || 'qwen3.5-122b-a10b';
const EMBEDDING = process.env.LM_STUDIO_EMBEDDING_MODEL || 'text-embedding-nomic-embed-text-v1.5';
// A captured page is up to 24,000 characters (about 6,000 tokens) plus the schema and the reply.
const CHAT_CONTEXT = process.env.LM_STUDIO_CHAT_CONTEXT || '32768';
// The entry-agent model also runs the capture answer lookup, which sends the page and reasons at length.
const AGENT_CONTEXT = process.env.LM_STUDIO_AGENT_CONTEXT || '32768';

const args = new Set(process.argv.slice(2));

function lms(...cmd) {
  return spawnSync('lms', cmd, { encoding: 'utf8' });
}

function fail(message) {
  console.error(`[llm:up] ${message}`);
  process.exit(1);
}

if (lms('--version').error) {
  fail('The `lms` CLI was not found. Open LM Studio once, then run: ~/.lmstudio/bin/lms bootstrap');
}

if (args.has('--down')) {
  lms('unload', '--all');
  console.log('[llm:up] all models unloaded');
  process.exit(0);
}

// Starts the server, or reports that it is already running.
const server = lms('server', 'start');
const serverText = `${server.stdout}${server.stderr}`;
if (server.status !== 0 && !/already running|running on port/i.test(serverText)) {
  fail(`could not start the LM Studio server:\n${serverText.trim()}`);
}
console.log('[llm:up] LM Studio server is running');

function loadedKeys() {
  const ps = lms('ps', '--json');
  try {
    return new Set(JSON.parse(ps.stdout).map((model) => model.identifier));
  } catch {
    return new Set();
  }
}

function ensureLoaded(model, extra = []) {
  if (loadedKeys().has(model)) {
    console.log(`[llm:up] ${model} already loaded`);
    return;
  }
  console.log(`[llm:up] loading ${model} ...`);
  const result = spawnSync('lms', ['load', model, '-y', ...extra], { stdio: 'inherit' });
  if (result.status !== 0) {
    fail(`failed to load ${model}. Check the name with: lms ls`);
  }
}

ensureLoaded(CHAT, ['--context-length', CHAT_CONTEXT]);
ensureLoaded(EMBEDDING);
if (args.has('--entry')) {
  ensureLoaded(AGENT, ['--context-length', AGENT_CONTEXT]);
}
console.log('[llm:up] ready');

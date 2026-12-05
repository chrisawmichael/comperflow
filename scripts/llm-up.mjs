#!/usr/bin/env node
/**
 * Starts the LM Studio server and loads the models ComperFlow needs.
 *
 *   npm run llm:up              capture model + embedding model
 *   npm run llm:up -- --analysis   also load the analysis model (large): the capture answer lookup
 *                                  (--agent and --entry are older names for the same flag)
 *   npm run llm:up -- --down    unload every model
 *
 * Why this exists: LM Studio can load a model on the first request, but that
 * path uses the default 8,192-token context, makes the first capture wait on a
 * ~15 GB load, and (with "unload previous JIT model" on) can evict the chat model
 * every time the embedding model is called. Loading explicitly avoids all three.
 *
 * Model names and the context size come from the same environment variables the
 * API reads (LM_STUDIO_CHAT_MODEL, LM_STUDIO_ANALYSIS_MODEL, CAPTURE_MODEL,
 * LM_STUDIO_EMBEDDING_MODEL), read from .env as the services do, so the two never
 * disagree. A CAPTURE_MODEL equal to the analysis model loads it even without --analysis.
 * The LM_STUDIO_AGENT_* names from before the Enter agent was removed are still read as fallbacks. Models that are already
 * loaded are left alone. Requires the `lms` CLI that ships with LM Studio.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Read the repo's .env like the services do (variables already set in the shell win).
const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}

const CHAT = process.env.LM_STUDIO_CHAT_MODEL || 'gemma-3-27b-it-qat';
const ANALYSIS =
  process.env.LM_STUDIO_ANALYSIS_MODEL || process.env.LM_STUDIO_AGENT_MODEL || 'qwen3.5-122b-a10b';
const EMBEDDING = process.env.LM_STUDIO_EMBEDDING_MODEL || 'text-embedding-nomic-embed-text-v1.5';
// Page analysis can use its own model (CAPTURE_MODEL); unset means the chat model does it.
const CAPTURE = process.env.CAPTURE_MODEL?.trim() || CHAT;
// A captured page is up to 24,000 characters (about 6,000 tokens) plus the schema and the reply.
const CHAT_CONTEXT = process.env.LM_STUDIO_CHAT_CONTEXT || '32768';
// The analysis model runs the capture answer lookup, which sends the page, and page analysis
// when CAPTURE_MODEL names it: 65536 fits a 60,000-character page plus a 16,000-token reply.
const ANALYSIS_CONTEXT = process.env.LM_STUDIO_ANALYSIS_CONTEXT || process.env.LM_STUDIO_AGENT_CONTEXT || '32768';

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
// A capture model that is the analysis model is loaded once, with the analysis context.
const captureIsAnalysis = CAPTURE === ANALYSIS;
if (args.has('--analysis') || args.has('--agent') || args.has('--entry') || captureIsAnalysis) {
  ensureLoaded(ANALYSIS, ['--context-length', ANALYSIS_CONTEXT]);
}
if (CAPTURE !== CHAT && !captureIsAnalysis) {
  ensureLoaded(CAPTURE, ['--context-length', CHAT_CONTEXT]);
}
console.log('[llm:up] ready');

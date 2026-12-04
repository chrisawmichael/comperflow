import { fileURLToPath } from 'node:url';
import { createCaptureApiServer } from './capture-api';
import { capturePage, enrichDraftFromTerms } from './capture';
import { entryUrlLoads } from './entry-url';
import { entryProfileFromEnv, resolveEntryBrowserPath } from './entry';
import { resolvePort, runService } from './http-kit';
import { createIngestClient } from './ingest-client';
import { createLlmProvider } from './llm';
import { createOutbox } from './outbox';
import { createOutboxSubmitter } from './outbox-flusher';
import { createReadClient } from './read-client';
import { fetchPublicText } from './safe-fetch';
import { createSpool, toReportEvent } from './spool';
import {
  createCaptureReporter,
  createSpoolWorker,
  resolveDoneRetentionMs,
  resolveLlmConcurrency,
  resolveMaxAttempts,
  resolvePollMs,
  resolveRetryDelayMs,
} from './spool-worker';
import { createTermsEnricher } from './terms-enrich';

const port = resolvePort('CAPTURE_API_PORT', 3100);
const host = process.env['HOST'] || '127.0.0.1';
const ingestUrl = process.env['INGEST_API_URL'] || 'http://127.0.0.1:3200';
const readUrl = process.env['READ_API_URL'] || 'http://127.0.0.1:3300';
const serviceKey = process.env['INGEST_SERVICE_KEY'];
const outboxDir = process.env['OUTBOX_DIR'] || fileURLToPath(new URL('../../.data/outbox', import.meta.url));
const spoolDir = process.env['SPOOL_DIR'] || fileURLToPath(new URL('../../.data/spool', import.meta.url));
const llm = createLlmProvider();
const agentLlm = createLlmProvider(process.env, { role: 'agent' });

if (!serviceKey) {
  console.warn('Warning: INGEST_SERVICE_KEY is not set, so ingest-api will refuse captured drafts and they stay queued.');
}

const log = (message: string): void => console.log(message);
const ingest = createIngestClient({ baseUrl: ingestUrl, serviceKey });
const enrichFromTerms = createTermsEnricher({ llm, fetchText: (url) => fetchPublicText(url), ingest });
const submitter = createOutboxSubmitter({
  outbox: createOutbox({ dir: outboxDir }),
  client: ingest,
  // Queued drafts get the same terms enrichment a direct capture gets.
  onDelivered: (draft, response) => enrichDraftFromTerms(enrichFromTerms, draft, response, new Set()),
  log,
});
const reporter = createCaptureReporter(ingest, { log });
const spool = createSpool({
  dir: spoolDir,
  onQuarantine: (record) => void reporter.report(toReportEvent(record, new Date().toISOString())),
});
// Pages are analysed here, one file at a time, never inside the capture request.
const spoolWorker = createSpoolWorker({
  spool,
  reporter,
  log,
  process: (page) =>
    capturePage(page, {
      llm,
      answerLlm: agentLlm,
      ingest: (payload) => submitter.submit(payload),
      enrichFromTerms,
      checkEntryUrl: (url) => entryUrlLoads(url),
      onWarning: (message) => log(`Capture warning: ${message}`),
    }),
});
const server = createCaptureApiServer({
  ingest,
  spool,
  reporter,
  reader: createReadClient({ baseUrl: readUrl }),
  submitter,
  log,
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

runService(server, {
  name: 'capture-api',
  port,
  host,
  onListening: () => {
    console.log(`Models — capture: ${llm.chatModel} | entry: ${agentLlm.chatModel} (${llm.name})`);
    console.log(`Outbox: ${outboxDir} -> ${ingestUrl}`);
    console.log(
      `Spool: ${spoolDir} | ${resolveLlmConcurrency()} at once (LLM_CONCURRENCY), ${resolveMaxAttempts()} attempts, ` +
        `retry after ${resolveRetryDelayMs()} ms, poll ${resolvePollMs()} ms, keep done ${resolveDoneRetentionMs() / 86_400_000} days`,
    );
    submitter.start();
    void spoolWorker.start().catch((error: unknown) => console.error('Capture spool failed to start:', error));
  },
  onShutdown: () => {
    spoolWorker.stop();
    submitter.stop();
  },
});

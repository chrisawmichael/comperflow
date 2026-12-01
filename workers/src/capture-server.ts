import { fileURLToPath } from 'node:url';
import { createCaptureApiServer } from './capture-api';
import { enrichDraftFromTerms } from './capture';
import { resolveLlmConcurrency } from './capture-queue';
import { entryProfileFromEnv, resolveEntryBrowserPath } from './entry';
import { resolvePort, runService } from './http-kit';
import { createIngestClient } from './ingest-client';
import { createLlmProvider } from './llm';
import { createOutbox } from './outbox';
import { createOutboxSubmitter } from './outbox-flusher';
import { createReadClient } from './read-client';
import { fetchPublicText } from './safe-fetch';
import { createTermsEnricher } from './terms-enrich';

const port = resolvePort('CAPTURE_API_PORT', 3100);
const host = process.env['HOST'] || '127.0.0.1';
const ingestUrl = process.env['INGEST_API_URL'] || 'http://127.0.0.1:3200';
const readUrl = process.env['READ_API_URL'] || 'http://127.0.0.1:3300';
const serviceKey = process.env['INGEST_SERVICE_KEY'];
const outboxDir = process.env['OUTBOX_DIR'] || fileURLToPath(new URL('../../.data/outbox', import.meta.url));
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
const server = createCaptureApiServer({
  ingest,
  reader: createReadClient({ baseUrl: readUrl }),
  submitter,
  enrichFromTerms,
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

/**
 * A queued capture can wait many minutes behind the tabs sent before it, so the HTTP timeouts
 * must outlast the whole queue rather than a single request: 15 minutes for the request itself,
 * and the same for the headers phase and for idle keep-alive sockets (Node's defaults are 60s
 * and 5s, which would cut a waiting capture off).
 *
 * `setTimeout` is left at Node's default of no timeout for the same reason: the socket is idle
 * while the capture waits in line.
 */
const REQUEST_TIMEOUT_MS = 900_000;
server.requestTimeout = REQUEST_TIMEOUT_MS;
server.headersTimeout = REQUEST_TIMEOUT_MS;
server.keepAliveTimeout = REQUEST_TIMEOUT_MS;

runService(server, {
  name: 'capture-api',
  port,
  host,
  onListening: () => {
    console.log(`Models — capture: ${llm.chatModel} | entry: ${agentLlm.chatModel} (${llm.name})`);
    console.log(`Outbox: ${outboxDir} -> ${ingestUrl}`);
    console.log(`Capture queue: ${resolveLlmConcurrency()} capture(s) at once (LLM_CONCURRENCY)`);
    submitter.start();
  },
  onShutdown: () => submitter.stop(),
});
